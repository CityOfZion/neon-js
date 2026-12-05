import { CONST, rpc, tx, u, wallet } from "@cityofzion/neon-core";
import { NetworkFacade } from "../src/NetworkFacade";

const account = new wallet.Account(
  "KxyjQ8eUa4FHt3Gvioyt1Wz29cTUrE4eTqX3yFSk1YFCsPL8uNsY",
);
const recipient = new wallet.Account(
  "L1QqQJnpBwbsPGAuutuzPTac8piqvbR1HRjrY5qHup48TBCBFe4g",
);

const verificationScript = u.HexString.fromBase64(
  account.contract.script,
).toString();

function makeFacade(overrides: Record<string, jest.Mock> = {}): {
  client: rpc.NeoServerRpcClient;
  facade: Promise<NetworkFacade>;
} {
  const client = {
    getVersion: jest.fn().mockResolvedValue({ protocol: { network: 5195086 } }),
    invokeScript: jest
      .fn()
      .mockResolvedValue({ state: "HALT", gasconsumed: "2028078" }),
    calculateNetworkFee: jest.fn().mockResolvedValue("1230610"),
    invokeFunction: jest.fn(),
    ...overrides,
  } as unknown as rpc.NeoServerRpcClient;
  return { client, facade: NetworkFacade.fromConfig({ node: client }) };
}

describe("NetworkFacade fee estimation", () => {
  test("estimateTransferFee returns system and network fee", async () => {
    const { client, facade } = makeFacade();
    const f = await facade;
    const result = await f.estimateTransferFee([
      {
        from: account,
        to: recipient.address,
        contractHash: CONST.NATIVE_CONTRACT_HASH.GasToken,
        integerAmt: 100,
      },
    ]);

    expect(result.systemFee.toString()).toBe("2028078");
    expect(result.networkFee.toString()).toBe("1230610");
    expect(client.invokeScript).toHaveBeenCalledTimes(1);
    expect(client.calculateNetworkFee).toHaveBeenCalledTimes(1);
  });

  test("estimateTransferFee converts decimalAmt using token decimals", async () => {
    const { client, facade } = makeFacade({
      invokeScript: jest
        .fn()
        .mockResolvedValueOnce({
          state: "HALT",
          gasconsumed: "0",
          stack: [
            { type: "ByteString", value: "R0FT" },
            { type: "Integer", value: "8" },
            { type: "Integer", value: "1000000" },
          ],
        })
        .mockResolvedValueOnce({ state: "HALT", gasconsumed: "100" }),
    });
    const f = await facade;
    const result = await f.estimateTransferFee([
      {
        from: account,
        to: recipient.address,
        contractHash: CONST.NATIVE_CONTRACT_HASH.GasToken,
        decimalAmt: 1.5,
      },
    ]);
    expect(result.systemFee.toString()).toBe("100");
    expect(client.invokeScript).toHaveBeenCalledTimes(2);
    // 1.5 with 8 decimals = 150000000, pushed as little endian int32
    const transferScript = (client.invokeScript as jest.Mock).mock.calls[1][0];
    expect(transferScript.toString()).toContain("80d1f008");
  });

  test("estimateTransferFee throws without an amount", async () => {
    const { facade } = makeFacade();
    const f = await facade;
    await expect(
      f.estimateTransferFee([
        {
          from: account,
          to: recipient.address,
          contractHash: CONST.NATIVE_CONTRACT_HASH.GasToken,
        },
      ]),
    ).rejects.toThrow("no amount specified!");
  });

  test("estimateFees does not modify the transaction", async () => {
    const { facade } = makeFacade();
    const f = await facade;
    const txn = new tx.Transaction({
      script: "0c0101",
      signers: [{ account: account.scriptHash, scopes: "CalledByEntry" }],
      witnesses: [
        {
          invocationScript: "",
          verificationScript: verificationScript,
        },
      ],
    });
    const before = txn.serialize(true);
    const result = await f.estimateFees(txn);
    expect(result.systemFee).toEqual(u.BigInteger.fromNumber(2028078));
    expect(txn.serialize(true)).toBe(before);
  });

  test("estimateFees throws when the script faults", async () => {
    const { facade } = makeFacade({
      invokeScript: jest
        .fn()
        .mockResolvedValue({ state: "FAULT", gasconsumed: "0" }),
    });
    const f = await facade;
    const txn = new tx.Transaction({
      script: "0c0101",
      signers: [{ account: account.scriptHash, scopes: "CalledByEntry" }],
      witnesses: [
        { invocationScript: "", verificationScript: verificationScript },
      ],
    });
    await expect(f.estimateFees(txn)).rejects.toThrow(/FAULT/);
  });
});
