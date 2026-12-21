import type {
  CommandDispatchPayload,
  CommandLogEntry,
  CommandResultPayload,
  CommandSendPayload,
} from "@raiko/shared-types";
import { ActivityModule } from "../activity/activity.module.js";
import type { CommandResultRecord, CommandsRepository } from "./commands.repository.js";
import { CommandDispatcher, type DispatchResult } from "./command-dispatcher.js";
import { OPERATOR, ownerIdOf, type Principal } from "../auth/principal.js";

/** A command that has not reached its PC after this long is dropped, never run late. */
export const COMMAND_TTL_MS = 2 * 60_000;

const EXPIRED = "The PC did not come back in time, so this was not run.";

export class CommandsModule {
  private readonly expiryTimers = new Set<NodeJS.Timeout>();
  private readonly changeListeners = new Set<() => void>();

  constructor(
    private readonly repository: CommandsRepository,
    private readonly dispatcher: CommandDispatcher,
    private readonly activity: ActivityModule,
    private readonly limit = 200,
    private readonly ttlMs = COMMAND_TTL_MS,
  ) {}

  async dispatch(payload: CommandSendPayload): Promise<{ ok: boolean; message: string }> {
    const dispatchPayload: CommandDispatchPayload = {
      ...payload,
      createdAt: new Date().toISOString(),
      ...(payload.args ? { args: payload.args } : {}),
    };

    const stored = await this.repository.storePending({
      commandId: dispatchPayload.commandId,
      sourceDeviceId: dispatchPayload.sourceDeviceId,
      targetAgentId: dispatchPayload.targetAgentId,
      action: dispatchPayload.action,
      createdAt: dispatchPayload.createdAt,
      ...(dispatchPayload.args ? { args: dispatchPayload.args } : {}),
    });
    if (!stored) {
      return { ok: false, message: "That command was already sent. Try again." };
    }

    const result = await this.deliver(dispatchPayload);
    if (result.ok) {
      if (result.completed) {
        await this.finish(dispatchPayload, "success", result.message);
      }
      await this.activity.track("command.dispatch", payload.sourceDeviceId, `${payload.action} -> ${payload.targetAgentId}`);
      return result;
    }

    const reconnecting = result.offline
      ? await this.dispatcher.reconnectingAgentName(payload.targetAgentId)
      : undefined;
    if (reconnecting) {
      this.expireLater();
      await this.activity.track("command.queued", payload.sourceDeviceId, `${payload.action} -> ${payload.targetAgentId}`);
      // It may have come back between the first try and now, before this command was looked for.
      await this.resume(payload.targetAgentId);
      return { ok: true, message: `${reconnecting} is reconnecting. This runs as soon as it is back.` };
    }

    await this.finish(dispatchPayload, "failed", result.message);
    await this.activity.track("command.rejected", payload.sourceDeviceId, result.message);
    return result;
  }

  /** Sends an agent that has just connected what it missed, unless it is too old to run. */
  async resume(agentId: string): Promise<void> {
    const since = new Date(Date.now() - this.ttlMs).toISOString();
    for (const command of await this.repository.listUndelivered(agentId, since)) {
      const result = await this.deliver(command);
      if (result.offline) {
        return; // It dropped off again; the next registration picks up from here.
      }
      if (!result.ok) {
        await this.finish(command, "failed", result.message);
      }
    }
  }

  /** The agent has written the command down and will run it. */
  async markReceived(commandId: string, agentId: string): Promise<void> {
    await this.repository.markDelivered(commandId, agentId, new Date().toISOString());
  }

  /** Fails commands too old to run, including any left over from before a server restart. */
  async expireStale(): Promise<void> {
    const now = Date.now();
    const expired = await this.repository.expireUndelivered(
      new Date(now - this.ttlMs).toISOString(),
      EXPIRED,
      new Date(now).toISOString(),
    );
    if (expired > 0) {
      for (const listener of this.changeListeners) {
        listener();
      }
    }
  }

  /** Called at startup: drops what is already too old and times out the rest. */
  async start(): Promise<void> {
    await this.expireStale();
    this.expireLater();
  }

  stop(): void {
    for (const timer of this.expiryTimers) {
      clearTimeout(timer);
    }
    this.expiryTimers.clear();
  }

  /** Called when commands change without a message from a client. */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /**
   * An agent that confirms commands can be sent the same one twice, so it stays
   * undelivered until the agent says so. An older agent would run it twice, so it
   * counts as delivered before it is sent.
   */
  private async deliver(command: CommandDispatchPayload): Promise<DispatchResult> {
    if (this.dispatcher.resumesCommands(command.targetAgentId)) {
      const result = await this.dispatcher.dispatch(command);
      if (result.ok) {
        this.expireLater();
      }
      return result;
    }
    if (!this.dispatcher.isReachable(command.targetAgentId)) {
      return this.dispatcher.dispatch(command);
    }
    const first = await this.repository.markDelivered(
      command.commandId,
      command.targetAgentId,
      new Date().toISOString(),
    );
    if (!first) {
      return { ok: true, message: "Command dispatched." };
    }
    const { ok, message } = await this.dispatcher.dispatch(command);
    return { ok, message };
  }

  /** Closes a command the server settled itself. */
  private async finish(
    command: CommandDispatchPayload,
    status: CommandResultRecord["status"],
    output: string,
  ): Promise<void> {
    await this.repository.recordOutcome({
      commandId: command.commandId,
      agentId: command.targetAgentId,
      action: command.action,
      status,
      output,
      completedAt: new Date().toISOString(),
    });
  }

  private expireLater(): void {
    const timer = setTimeout(() => {
      this.expiryTimers.delete(timer);
      this.expireStale().catch(() => {
        // The database is away. Try once more later instead of leaving it pending.
        this.expireLater();
      });
    }, this.ttlMs + 50);
    timer.unref();
    this.expiryTimers.add(timer);
  }

  async recordResult(payload: CommandResultPayload): Promise<boolean> {
    const recorded = await this.repository.recordResult(payload);
    if (!recorded) {
      return false;
    }

    await this.activity.track("command.result", payload.agentId, `${payload.action} => ${payload.status}`);
    return true;
  }

  async list(principal: Principal = OPERATOR): Promise<CommandLogEntry[]> {
    return this.repository.listRecent(this.limit, ownerIdOf(principal));
  }
}
