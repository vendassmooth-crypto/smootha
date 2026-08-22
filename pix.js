const { createStaticPix, hasError } = require('pix-utils');
const QRCode = require('qrcode');

/**
 * Remove acentos de nome/cidade — o padrão EMV do Pix não lida bem com
 * caracteres acentuados, e isso pode fazer o app do banco não conseguir
 * ler o Pix corretamente.
 */
function stripAccents(str) {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Gera o payload "Pix Copia e Cola" (BR Code) válido, usando a biblioteca
 * pix-utils (testada e usada pela comunidade), evitando bugs de formatação
 * manual do padrão EMV do Banco Central.
 */
function buildPixPayload({ key, merchantName, merchantCity, amount, txid, description }) {
  const cleanTxid = (txid || 'SMOOTHVENDAS').replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || 'SMOOTHVENDAS';

  if (!key || !key.trim()) {
    throw new Error('Nenhuma chave Pix configurada.');
  }

  const pix = createStaticPix({
    merchantName: stripAccents(merchantName || 'SMOOTH VENDAS').slice(0, 25),
    merchantCity: stripAccents(merchantCity || 'SAO PAULO').slice(0, 15),
    pixKey: key.trim(),
    infoAdicional: description ? stripAccents(description).slice(0, 25) : undefined,
    transactionAmount: amount ? Number(amount) : undefined,
    txid: cleanTxid
  });

  if (hasError(pix)) {
    throw new Error('Payload Pix inválido: ' + pix.toString());
  }

  return pix.toBRCode();
}

/**
 * Gera um Buffer PNG do QR Code a partir do payload Pix.
 */
async function generateQrCodeBuffer(payload) {
  return QRCode.toBuffer(payload, {
    errorCorrectionLevel: 'M',
    type: 'png',
    margin: 2,
    scale: 8,
    color: { dark: '#000000', light: '#FFFFFF' }
  });
}

module.exports = { buildPixPayload, generateQrCodeBuffer };
