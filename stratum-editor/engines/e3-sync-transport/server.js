// E3: start HTTP, plus HTTPS/WSS when a certificate exists.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { app } from './http-api.js';
import { onUpgrade } from './ws-server.js';
import { httpsEnabled, httpsPort, certFile, keyFile } from './http-util.js';
import { signingKeys, ENCRYPT_AT_REST } from '../e4-crypto-audit/crypto.js';

export function start({ port = Number(process.env.PORT || 3000), tls = true, quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;

  const httpServer = http.createServer(app);
  httpServer.on('upgrade', onUpgrade);
  httpServer.listen(port, () => {
    log(`Stratum Legal-Vault running at http://localhost:${httpServer.address().port}`);
  });

  let httpsServer = null;
  if (tls && httpsEnabled) {
    const tlsOptions = {
      cert: fs.readFileSync(certFile),
      key: fs.readFileSync(keyFile),
      minVersion: 'TLSv1.2',
    };
    httpsServer = https.createServer(tlsOptions, app);
    httpsServer.on('upgrade', onUpgrade);
    httpsServer.listen(httpsPort, () => {
      log(`Stratum Legal-Vault (TLS) running at https://localhost:${httpsPort}`);
    });
  }

  log(`encryption at rest: ${ENCRYPT_AT_REST ? 'AES-256-GCM' : 'off'} · audit key ${signingKeys().keyId}`);

  return {
    httpServer,
    httpsServer,
    close: () => {
      httpServer.close();
      httpsServer?.close();
    },
  };
}
