// The upstream supplies read-only Base state to Anvil. Transaction signing
// and funding are confined to a fresh loopback node and disposable keys.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import {
  erc20Abi,
  createPublicClient,
  http,
  keccak256,
  encodeAbiParameters,
  parseTransaction,
  toHex,
} from 'viem';
import { base } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const token = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const block = 68168062;
const blockHash = '0xb92f35bd6964b0f2ec84d87259a5e7a41c426a0939133e97030ab652d6cf1098';

function binary() {
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const name = '@foundry-rs/anvil-' + process.platform + '-' + arch;
  return join(
    dirname(createRequire(import.meta.url).resolve(name + '/package.json')),
    'bin',
    process.platform === 'win32' ? 'anvil.exe' : 'anvil',
  );
}

async function address(child) {
  let output = '';
  for await (const chunk of child.stdout) {
    output += chunk.toString();
    const match = output.match(/Listening on 127\.0\.0\.1:(\d+)\s/);
    if (match) return 'http://127.0.0.1:' + match[1];
    output = output.slice(-1024);
  }
  throw Error('Local fork unavailable. Check the Base archive RPC or use /demo.');
}

async function connect(url) {
  const client = createPublicClient({
    chain: base,
    transport: http(url, { retryCount: 0, timeout: 15000 }),
    cacheTime: 0,
  });
  const rpc = (method, params = []) => client.request({ method, params });
  assert.match(String(await rpc('web3_clientVersion')), /anvil/i);
  assert.equal(await client.getChainId(), 8453);
  assert.equal((await client.getBlock({ blockNumber: BigInt(block) })).hash, blockHash);
  // EIP-3009 uses the chain clock. Advance only our local fork to wall time.
  await rpc('evm_setNextBlockTimestamp', [Math.floor(Date.now() / 1000)]);
  await rpc('evm_mine');
  const signer = privateKeyToAccount(generatePrivateKey());
  await rpc('anvil_setBalance', [signer.address, toHex(10n ** 18n)]);
  return {
    localRpc: url,
    async attach({ billing, settlements, account }) {
      const { Relayer } = billing('./src/adapters/crypto/x402/relayer');
      const balance = () =>
        client.readContract({
          address: token,
          abi: erc20Abi,
          authorizationList: undefined,
          functionName: 'balanceOf',
          args: [account.address],
        });
      assert.equal(await balance(), 0n);
      // On the pinned Base USDC proxy the balances mapping is at slot 9.
      // Abort on a layout mismatch. No existing account is impersonated.
      const slot = keccak256(
        encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account.address, 9n]),
      );
      await rpc('anvil_setStorageAt', [token, slot, toHex(1_000_000n, { size: 32 })]);
      assert.equal(await balance(), 1_000_000n, 'Local USDC fixture was not funded');
      this.balance = balance;
      const relayer = new Relayer(
        {
          address: signer.address,
          signTransaction: unsigned => signer.signTransaction(parseTransaction(unsigned)),
        },
        client,
        { maxFeePerGasWei: 10_000_000_000n, maxTxCostWei: 10n ** 16n, dailyBudgetWei: 10n ** 17n },
      );
      settlements.relayer = async () => relayer;
    },
    balance: undefined,
    async confirm(hash) {
      const receipt = await client.getTransactionReceipt({ hash });
      assert.equal(receipt.status, 'success');
      assert.equal(await this.balance(), 980000n);
      return { forkBlock: block, block: String(receipt.blockNumber), gas: String(receipt.gasUsed), tx: hash };
    },
  };
}

export async function withFork(run) {
  const child = spawn(
    binary(),
    [
      '--host',
      '127.0.0.1',
      '--port',
      '0',
      '--no-cors',
      '--accounts',
      '0',
      '--fork-url',
      'https://base-rpc.publicnode.com',
      '--fork-block-number',
      String(block),
      '--chain-id',
      '8453',
      '--no-rate-limit',
      '--retries',
      '1',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const exited = once(child, 'close');
  let reason = '';
  child.stderr.on('data', chunk => {
    reason = (reason + chunk).slice(-600);
  });
  const close = () => child.kill('SIGTERM');
  process.once('exit', close);
  process.once('SIGTERM', close);
  const timer = setTimeout(close, 100_000);
  try {
    const url = await address(child).catch(error => {
      throw Error(error.message + ' ' + reason);
    });
    child.stdout.resume();
    return await run(await connect(url));
  } finally {
    clearTimeout(timer);
    process.off('exit', close);
    process.off('SIGTERM', close);
    close();
    await exited;
  }
}
