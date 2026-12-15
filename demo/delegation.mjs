import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';

// An ephemeral test owner delegates to one agent for this wallet only.
// A verified login supplies the subject reference, never its access token.
export function delegate(wallet, subject) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const identity = {
    ownerDid: 'did:example:' + randomUUID(),
    agentDid: 'did:example:' + (subject ?? randomUUID()),
  };
  const grant = { ...identity, wallet, scope: 'wallet:pay', expires: Date.now() + 300_000 };
  const signature = sign(null, Buffer.from(JSON.stringify(grant)), privateKey);
  function enter(context) {
    const claimed = { ...grant, agentDid: context.agentDid, ownerDid: context.ownerDid };
    if (
      grant.expires <= Date.now() ||
      !verify(null, Buffer.from(JSON.stringify(claimed)), publicKey, signature)
    )
      throw Error('Test wallet delegation refused');
    return { address: wallet };
  }
  return { identity, enter, reference: subject ?? identity.agentDid.slice(-12), linked: Boolean(subject) };
}
