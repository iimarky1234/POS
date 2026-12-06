import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { formatDateTimeVN, formatQty, formatVND } from '../../shared/format.ts';
import type { Order, StoreSettings } from '../../shared/types.ts';
import { buildVietQRPayload } from '../../shared/vietqr.ts';

interface ReceiptK58Props {
  order: Order;
  settings: StoreSettings;
  preview?: boolean;
}

export function ReceiptK58({ order, settings, preview = false }: ReceiptK58Props) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const showQr = order.payment_method === 'transfer' && order.total > 0;

  useEffect(() => {
    let active = true;
    if (!showQr) {
      setQrDataUrl('');
      return;
    }
    const payload = buildVietQRPayload({
      bankBin: settings.bank_bin,
      accountNumber: settings.bank_account_no,
      amount: order.total,
      description: order.order_code,
    });
    QRCode.toDataURL(payload, {
      width: 240,
      margin: 1,
      color: { dark: '#000000', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [showQr, settings.bank_bin, settings.bank_account_no, order.total, order.order_code]);

  return (
    <div
      style={{
        width: '48mm',
        margin: '0 auto',
        padding: '2mm',
        backgroundColor: '#FFFFFF',
        color: '#000000',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
        fontSize: '11.5px',
        lineHeight: 1.35,
        boxSizing: 'border-box',
        ...(preview
          ? {
              border: '1px solid #cbd5e1',
              boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
            }
          : {}),
      }}
    >
      {/* 1. Store Header */}
      <div style={{ textAlign: 'center', marginBottom: '4px' }}>
        <div style={{ fontSize: '14px', fontWeight: 800, textTransform: 'uppercase' }}>
          {settings.store_name}
        </div>
        {settings.store_address && (
          <div style={{ fontSize: '11px' }}>{settings.store_address}</div>
        )}
        {settings.store_phone && (
          <div style={{ fontSize: '11px', fontWeight: 600 }}>ĐT: {settings.store_phone}</div>
        )}
      </div>

      <div style={{ borderTop: '1px dashed #000', margin: '5px 0' }} />

      {/* 2. Meta Info */}
      <div style={{ fontSize: '11px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Số HĐ:</span>
          <span style={{ fontWeight: 700 }}>{order.order_code}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Ngày:</span>
          <span>{formatDateTimeVN(order.created_at)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Khách:</span>
          <span style={{ fontWeight: 600 }}>{order.customer_name || 'Khách lẻ'}</span>
        </div>
        {order.status === 'voided' && (
          <div style={{ textAlign: 'center', fontWeight: 800, marginTop: '2px' }}>
            *** ĐƠN ĐÃ HỦY ***
          </div>
        )}
      </div>

      <div style={{ borderTop: '1px dashed #000', margin: '5px 0' }} />

      {/* 3. Compact 2-Line Item Layout */}
      <div>
        {(order.items || []).map((item) => (
          <div key={item.id} style={{ marginBottom: '4px' }}>
            <div style={{ fontWeight: 700, fontSize: '11.5px', wordBreak: 'break-word' }}>
              {item.product_name}
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '11px',
              }}
            >
              <span>
                {formatQty(item.quantity)} {item.unit_name} x {formatVND(item.unit_price)}
              </span>
              <span style={{ fontWeight: 600 }}>{formatVND(item.line_total)}</span>
            </div>
          </div>
        ))}
      </div>

      <div style={{ borderTop: '1px dashed #000', margin: '5px 0' }} />

      {/* 4. Summary */}
      <div style={{ fontSize: '11.5px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>Tạm tính:</span>
          <span>{formatVND(order.subtotal)}</span>
        </div>
        {order.discount_amount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Giảm giá:</span>
            <span>-{formatVND(order.discount_amount)}</span>
          </div>
        )}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '14px',
            fontWeight: 800,
            margin: '3px 0',
          }}
        >
          <span>TỔNG CỘNG:</span>
          <span>{formatVND(order.total)}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>
            {order.payment_method === 'transfer' ? 'Chuyển khoản:' : 'Tiền khách đưa:'}
          </span>
          <span>{formatVND(order.paid_amount)}</span>
        </div>

        {order.change_amount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
            <span>Tiền thối lại:</span>
            <span>{formatVND(order.change_amount)}</span>
          </div>
        )}

        {order.debt_amount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
            <span>Ghi nợ:</span>
            <span>{formatVND(order.debt_amount)}</span>
          </div>
        )}
      </div>

      {/* 5. Optional VietQR */}
      {showQr && qrDataUrl && (
        <div style={{ textAlign: 'center', marginTop: '6px' }}>
          <img
            src={qrDataUrl}
            alt="VietQR"
            style={{ width: '120px', height: '120px', margin: '0 auto', display: 'block' }}
          />
          <div style={{ fontSize: '10.5px', marginTop: '2px' }}>Quét mã VietQR để thanh toán</div>
        </div>
      )}

      <div style={{ borderTop: '1px dashed #000', margin: '6px 0 4px' }} />

      {/* 6. Footer */}
      <div style={{ textAlign: 'center', fontSize: '11px', fontWeight: 600 }}>
        {settings.receipt_footer || 'Cảm ơn quý khách!'}
      </div>
    </div>
  );
}
