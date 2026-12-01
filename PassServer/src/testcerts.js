import crypto from 'node:crypto';
import forge from 'node-forge';

function keyPair() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const key = forge.pki.privateKeyFromPem(privateKey);
  return { key, publicKey: forge.pki.setRsaPublicKey(key.n, key.e), pem: privateKey };
}

function certificate({ subject, issuer, publicKey, signingKey, ca }) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = crypto.randomBytes(8).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  cert.setSubject(subject);
  cert.setIssuer(issuer);
  cert.setExtensions(ca
    ? [{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true }]
    : [{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true }]);
  cert.sign(signingKey, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

/**
 * Throwaway certificates shaped like Apple's: a stand-in WWDR authority and a "Pass Type ID"
 * certificate it signed, with the pass type in UID and the team in OU. Only for tests and
 * local runs. Wallet on a real iPhone won't accept passes signed with these.
 */
export function makeTestCerts({ passTypeId, teamId }) {
  const ca = keyPair();
  const caSubject = [{ name: 'commonName', value: 'Test WWDR (not Apple)' }];
  const wwdrPem = certificate({ subject: caSubject, issuer: caSubject, publicKey: ca.publicKey, signingKey: ca.key, ca: true });

  const pass = keyPair();
  const certPem = certificate({
    subject: [
      { type: '0.9.2342.19200300.100.1.1', value: passTypeId },
      { name: 'commonName', value: `Pass Type ID: ${passTypeId}` },
      { shortName: 'OU', value: teamId },
    ],
    issuer: caSubject,
    publicKey: pass.publicKey,
    signingKey: ca.key,
  });
  return { certPem, keyPem: pass.pem, wwdrPem };
}
