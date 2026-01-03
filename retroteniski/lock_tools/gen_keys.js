#!/usr/bin/env node
/**
 * Ed25519 ключове (най-сигурно): сайтът пази само PUBLIC key; PRIVATE key е само при теб.
 * Node.js 18+
 */
const { generateKeyPairSync } = require('crypto');

const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'der' },
  privateKeyEncoding: { type: 'pkcs8', format: 'der' }
});

console.log('PUBLIC_KEY_B64=' + Buffer.from(publicKey).toString('base64'));
console.log('PRIVATE_KEY_B64=' + Buffer.from(privateKey).toString('base64'));
console.log('\nВАЖНО: Пази PRIVATE_KEY_B64 офлайн. В сайта се слага само PUBLIC_KEY_B64.');
