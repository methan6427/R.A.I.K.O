import assert from "node:assert/strict";
import test from "node:test";
import {
  AgentCommand,
  ServerEventType,
  type AgentStatusPayload,
  type AgentSummary,
  type CommandDispatchPayload,
  type DeviceStatePayload,
} from "@raiko/shared-types";
import { bearer, startTestServer } from "./test-server.js";

const PC = "pc-desk";

/** Alice and Bob signed in, and one unclaimed PC online. */
async function start() {
  const server = await startTestServer();
  const credential = await server.addAgent(PC, null, "Desk PC");
  const pc = await server.connectAgent(credential);
  return {
    ...server,
    credential,
    pc,
    alice: await server.account("alice"),
    bob: await server.account("bob"),
    async issueCode(): Promise<{ agentId: string; code: string; expiresAt: string; owned: boolean }> {
      const issued = await server.app.inject({
        method: "POST",
        url: "/api/agents/claim-code",
        headers: bearer(credential),
      });
      assert.equal(issued.statusCode, 201);
      return issued.json();
    },
    claim: (headers: Record<string, string>, code: string) =>
      server.app.inject({ method: "POST", url: "/api/claims", headers, payload: { code } }),
    async listAgents(headers: Record<string, string>): Promise<string[]> {
      const listed = await server.app.inject({ method: "GET", url: "/api/agents", headers });
      return (listed.json() as { agents: AgentSummary[] }).agents.map((agent) => agent.id);
    },
  };
}

test("[SP04-C06] a claim code works once", async () => {
  const server = await start();
  try {
    const issued = await server.issueCode();
    assert.match(issued.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(issued.agentId, PC);
    assert.equal(issued.owned, false);
    assert.ok(Date.parse(issued.expiresAt) > Date.now());

    // Typed by hand: lower case and no dash still match.
    const claimed = await server.claim(server.alice.headers, issued.code.replace("-", "").toLowerCase());
    assert.equal(claimed.statusCode, 200);
    assert.equal((claimed.json() as { agent: AgentSummary }).agent.name, "Desk PC");
    assert.equal(await server.owner(PC), "alice");

    const again = await server.claim(server.bob.headers, issued.code);
    assert.equal(again.statusCode, 410);
    assert.equal((again.json() as { message: string }).message, "That code was already used. Show a new one on the PC.");
    assert.equal(await server.owner(PC), "alice");
  } finally {
    await server.close();
  }
});

test("[SP04-C06] a claim code expires, and a new code replaces the old one", async () => {
  const server = await start();
  try {
    const first = await server.issueCode();
    const second = await server.issueCode();

    const replaced = await server.claim(server.alice.headers, first.code);
    assert.equal(replaced.statusCode, 404);
    assert.equal((replaced.json() as { message: string }).message, "That code isn't valid. Check it and try again.");

    await server.database.query(`UPDATE agent_claim_codes SET expires_at = $1`, [
      new Date(Date.now() - 1000).toISOString(),
    ]);
    const expired = await server.claim(server.alice.headers, second.code);
    assert.equal(expired.statusCode, 410);
    assert.equal((expired.json() as { message: string }).message, "That code has expired. Show a new one on the PC.");
    assert.equal(await server.owner(PC), null);
  } finally {
    await server.close();
  }
});

test("[SP04-C06] the scanned PC appears in the user's list and takes commands", async () => {
  const server = await start();
  try {
    assert.deepEqual(await server.listAgents(server.alice.headers), []);
    assert.deepEqual(server.pc.ofType<AgentStatusPayload>(ServerEventType.AgentStatus), [{ owned: false }]);

    const phone = await server.connectPhone(server.alice.jwt, "phone-alice");
    assert.deepEqual((await phone.next<DeviceStatePayload>(ServerEventType.DeviceState)).agents, []);

    // The open app and the PC are told right away, without reconnecting.
    const { code } = await server.issueCode();
    assert.equal((await server.claim(server.alice.headers, code)).statusCode, 200);
    await phone.next<DeviceStatePayload>(ServerEventType.DeviceState, (state) =>
      state.agents.some((agent) => agent.id === PC),
    );
    await server.pc.next<AgentStatusPayload>(ServerEventType.AgentStatus, (status) => status.owned);

    assert.deepEqual(await server.listAgents(server.alice.headers), [PC]);
    assert.deepEqual(await server.listAgents(server.bob.headers), []);

    const sent = await server.app.inject({
      method: "POST",
      url: "/api/commands",
      headers: server.alice.headers,
      payload: { commandId: "cmd-1", sourceDeviceId: "phone-alice", targetAgentId: PC, action: AgentCommand.Lock },
    });
    assert.equal(sent.statusCode, 202);
    const dispatched = await server.pc.next<CommandDispatchPayload>(ServerEventType.CommandDispatch);
    assert.equal(dispatched.commandId, "cmd-1");
  } finally {
    await server.close();
  }
});

test("[SP04-C06] only the PC itself gets a code, and only a signed-in user claims", async () => {
  const server = await start();
  try {
    for (const headers of [server.bob.headers, bearer("raiko_pc_unknown"), {}]) {
      const refused = await server.app.inject({ method: "POST", url: "/api/agents/claim-code", headers });
      assert.equal(refused.statusCode, 401);
    }

    const { code } = await server.issueCode();
    assert.equal((await server.claim(bearer(server.credential), code)).statusCode, 401);
    assert.equal((await server.claim({}, code)).statusCode, 401);
    assert.equal((await server.claim(server.alice.headers, " - ")).statusCode, 400);
    assert.equal(await server.owner(PC), null);
  } finally {
    await server.close();
  }
});

test("[SP04-C09] a PC on an account gives out no code, so nobody at its screen can take it", async () => {
  const server = await start();
  try {
    const { code } = await server.issueCode();
    assert.equal((await server.claim(server.alice.headers, code)).statusCode, 200);

    const again = await server.app.inject({
      method: "POST",
      url: "/api/agents/claim-code",
      headers: bearer(server.credential),
    });
    assert.equal(again.statusCode, 200);
    assert.deepEqual(again.json(), { agentId: PC, owned: true });
  } finally {
    await server.close();
  }
});
