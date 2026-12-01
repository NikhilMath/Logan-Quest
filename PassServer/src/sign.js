import forge from 'node-forge';

/** The OID for a certificate subject's UID, which holds the Pass Type ID on Apple's pass certificates. */
const UID = '0.9.2342.19200300.100.1.1';

/**
 * Makes the function that signs a pass's manifest.json: a detached PKCS #7 signature by the
 * Pass Type ID certificate, with Apple's WWDR intermediate certificate included, as Wallet
 * requires. Throws straight away if the certificate doesn't belong to `passTypeId` and `teamId`,
 * so a mixed-up env var shows up at deploy time and not as a pass Wallet refuses.
 */
export function makeSigner({ certPem, keyPem, passphrase, wwdrPem, passTypeId, teamId }) {
  const cert = forge.pki.certificateFromPem(certPem);
  const key = passphrase
    ? forge.pki.decryptRsaPrivateKey(keyPem, passphrase)
    : forge.pki.privateKeyFromPem(keyPem);
  if (!key) throw new Error('PASS_KEY_PEM could not be read. Is PASS_KEY_PASSPHRASE right?');
  const wwdr = forge.pki.certificateFromPem(wwdrPem);

  const certUid = cert.subject.getField({ type: UID })?.value;
  if (passTypeId && certUid && certUid !== passTypeId) {
    throw new Error(`PASS_CERT_PEM is for ${certUid}, but PASS_TYPE_ID is ${passTypeId}.`);
  }
  const certTeam = cert.subject.getField('OU')?.value;
  if (teamId && certTeam && certTeam !== teamId) {
    throw new Error(`PASS_CERT_PEM belongs to team ${certTeam}, but TEAM_ID is ${teamId}.`);
  }
  const publicKey = forge.pki.publicKeyToPem(cert.publicKey);
  const keyPublic = forge.pki.publicKeyToPem(forge.pki.setRsaPublicKey(key.n, key.e));
  if (publicKey !== keyPublic) throw new Error('PASS_KEY_PEM is not the key for PASS_CERT_PEM.');

  return function sign(manifest) {
    const p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(manifest.toString('binary'));
    p7.addCertificate(cert);
    p7.addCertificate(wwdr);
    p7.addSigner({
      key,
      certificate: cert,
      digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
        { type: forge.pki.oids.messageDigest },
        { type: forge.pki.oids.signingTime, value: new Date() },
      ],
    });
    p7.sign({ detached: true });
    return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
  };
}
