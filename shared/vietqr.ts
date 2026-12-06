export interface VietnamBank {
  bin: string;
  shortName: string;
  name: string;
}

export const VIETNAM_BANKS: VietnamBank[] = [
  { bin: '970422', shortName: 'MB Bank', name: 'Ngân hàng TMCP Quân Đội (MB)' },
  { bin: '970436', shortName: 'Vietcombank', name: 'Ngân hàng Ngoại Thương (VCB)' },
  { bin: '970407', shortName: 'Techcombank', name: 'Ngân hàng Kỹ Thương (TCB)' },
  { bin: '970418', shortName: 'BIDV', name: 'Ngân hàng Đầu Tư & Phát Triển (BIDV)' },
  { bin: '970415', shortName: 'VietinBank', name: 'Ngân hàng Công Thương (VietinBank)' },
  { bin: '970416', shortName: 'ACB', name: 'Ngân hàng Á Châu (ACB)' },
  { bin: '970432', shortName: 'VPBank', name: 'Ngân hàng Việt Nam Thịnh Vượng (VPBank)' },
  { bin: '970405', shortName: 'Agribank', name: 'Ngân hàng Nông Nghiệp (Agribank)' },
  { bin: '970403', shortName: 'Sacombank', name: 'Ngân hàng Sài Gòn Thương Tín (Sacombank)' },
  { bin: '970423', shortName: 'TPBank', name: 'Ngân hàng Tiên Phong (TPBank)' },
  { bin: '970441', shortName: 'VIB', name: 'Ngân hàng Quốc Tế (VIB)' },
  { bin: '970437', shortName: 'HDBank', name: 'Ngân hàng Phát Triển TP.HCM (HDBank)' },
];

function tlv(tag: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${tag}${len}${value}`;
}

export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildVietQRPayload(params: {
  bankBin?: string;
  accountNumber?: string;
  amount?: number;
  description?: string;
}): string {
  const bin = (params.bankBin || '').replace(/\s+/g, '');
  const account = (params.accountNumber || '').replace(/\s+/g, '');
  const amount = Math.max(0, Math.round(params.amount || 0));
  const desc = (params.description || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 .\-_]/g, '')
    .slice(0, 25);

  if (!bin || !account) {
    return `VIETQR_DEMO|AMT=${amount}|REF=${desc || 'TAPHOA'}`;
  }

  const beneficiaryInfo = tlv('00', bin) + tlv('01', account);
  const merchantAccount = tlv('00', 'A000000727') + tlv('01', beneficiaryInfo) + tlv('02', 'QRIBFTTA');

  let payload = '';
  payload += tlv('00', '01'); // Payload Format Indicator
  payload += tlv('01', amount > 0 ? '12' : '11'); // Dynamic QR if amount present
  payload += tlv('38', merchantAccount);
  payload += tlv('53', '704'); // VND
  if (amount > 0) {
    payload += tlv('54', amount.toString());
  }
  payload += tlv('58', 'VN');
  if (desc) {
    payload += tlv('62', tlv('08', desc));
  }
  payload += '6304';
  const crc = crc16CcittFalse(payload);
  return payload + crc;
}
