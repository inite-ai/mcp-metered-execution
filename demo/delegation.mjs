import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';

// An ephemeral test owner delegates to test agents for this wallet only.
// A verified login supplies the subject reference, never its access token.
export function delegate(wallet, subject) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // Billing calls the owner's Auth subject ownerDid. Use an opaque user ID
  // here so neither the funding account nor its owner depends on an agent DID.
  const ownerDid = randomUUID();
  const walletId = randomUUID();
  const grants = new Map();
  function grantAgent(ref = randomUUID()) {
    const identity = { ownerDid, agentDid: 'did:example:' + ref };
    const grant = { ...identity, walletId, wallet, scope: 'wallet:pay', expires: Date.now() + 300_000 };
    const signature = sign(null, Buffer.from(JSON.stringify(grant)), privateKey);
    grants.set(identity.agentDid, { grant, signature });
    return identity;
  }
  const identity = grantAgent(subject);
  function enter(context) {
    const entry = grants.get(context.agentDid);
    if (!entry) throw Error('Test wallet delegation refused');
    const { grant, signature } = entry;
    const claimed = { ...grant, agentDid: context.agentDid, ownerDid: context.ownerDid };
    if (
      grant.expires <= Date.now() ||
      !verify(null, Buffer.from(JSON.stringify(claimed)), publicKey, signature)
    )
      throw Error('Test wallet delegation refused');
    return { id: walletId, address: wallet };
  }
  return {
    identity,
    enter,
    grantAgent,
    reference: subject ?? identity.agentDid.slice(-12),
    linked: Boolean(subject),
  };
}
