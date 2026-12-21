export type ConnectionStatus = "online" | "offline";
export type CommandExecutionStatus = "pending" | "success" | "failed";

export enum ClientEventType {
  DeviceRegister = "device.register",
  AgentRegister = "agent.register",
  CommandSend = "command.send",
  /** The agent has the command on disk and will run it. */
  CommandReceived = "command.received",
  CommandResult = "command.result",
  Heartbeat = "heartbeat",
}

export enum ServerEventType {
  Ack = "ack",
  Error = "error",
  DeviceState = "device.state",
  ActivitySnapshot = "activity.snapshot",
  CommandSnapshot = "command.snapshot",
  CommandDispatch = "command.dispatch",
  CommandResult = "command.result",
  /** To the agent: its result is saved, so it can stop resending it. */
  CommandResultSaved = "command.result.saved",
  /** To the agent: whether its PC is on an account. Sent when it registers and when that changes. */
  AgentStatus = "agent.status",
}

export enum AgentCommand {
  Shutdown = "shutdown",
  Restart = "restart",
  Sleep = "sleep",
  Lock = "lock",
  OpenApp = "open_app",
  OpenRemoteDesktop = "open_remote_desktop",
  WakeUp = "wake_up",
}

export interface RaikoEnvelope<TPayload> {
  type: ClientEventType | ServerEventType;
  payload: TPayload;
}

export interface DeviceRegisterPayload {
  deviceId: string;
  name: string;
  platform: string;
  kind: "mobile" | "desktop";
}

export interface AgentRegisterPayload {
  agentId: string;
  name: string;
  platform: string;
  supportedCommands?: AgentCommand[];
  macAddress?: string;
  /**
   * The agent confirms each command and never runs the same one twice, so an
   * unconfirmed command may be sent to it again after a reconnect.
   */
  resumesCommands?: boolean;
}

export interface CommandSendPayload {
  commandId: string;
  sourceDeviceId: string;
  targetAgentId: string;
  action: AgentCommand;
  args?: Record<string, unknown>;
}

export interface CommandDispatchPayload extends CommandSendPayload {
  createdAt: string;
}

export interface CommandReceivedPayload {
  commandId: string;
  agentId: string;
}

export interface CommandResultSavedPayload {
  commandId: string;
}

export interface AgentStatusPayload {
  /** False until someone adds the PC to their account with its code. */
  owned: boolean;
}

export interface CommandResultPayload {
  commandId: string;
  agentId: string;
  action: AgentCommand;
  status: "success" | "failed";
  output: string;
  completedAt: string;
}

export interface HeartbeatPayload {
  clientId: string;
  status: ConnectionStatus;
  sentAt: string;
}

export interface ErrorPayload {
  message: string;
}

export interface AckPayload {
  message: string;
}

export interface DeviceSummary {
  id: string;
  name: string;
  platform: string;
  kind: "mobile" | "desktop";
  status: ConnectionStatus;
  connectedAt: string;
  lastSeenAt: string;
}

export interface AgentSummary {
  id: string;
  name: string;
  platform: string;
  status: ConnectionStatus;
  connectedAt: string;
  lastSeenAt: string;
  supportedCommands: AgentCommand[];
  macAddress?: string;
}

export interface DeviceStatePayload {
  devices: DeviceSummary[];
  agents: AgentSummary[];
}

export interface ActivityEntry {
  type: string;
  actorId: string;
  detail: string;
  createdAt: string;
}

export interface ActivitySnapshotPayload {
  activity: ActivityEntry[];
}

export interface CommandLogEntry {
  commandId: string;
  sourceDeviceId: string;
  targetAgentId: string;
  action: AgentCommand;
  status: CommandExecutionStatus;
  args?: Record<string, unknown>;
  output?: string;
  createdAt: string;
  completedAt?: string;
}

export interface CommandSnapshotPayload {
  commands: CommandLogEntry[];
}
