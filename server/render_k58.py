#!/usr/bin/env python3
"""Render a 48mm (K58) Vietnamese thermal receipt PDF using PyCairo + Pango."""

from __future__ import annotations

import json
import math
import os
import sys
from typing import Any

import cairo
import gi

gi.require_version("Pango", "1.0")
gi.require_version("PangoCairo", "1.0")
from gi.repository import Pango, PangoCairo  # noqa: E402

PAGE_WIDTH_PT = 136.0
MARGIN_X_PT = 3.0
PADDING_Y_PT = 2.0
CONTENT_WIDTH_PT = PAGE_WIDTH_PT - 2.0 * MARGIN_X_PT
QR_SIZE_PT = 84.0


def fmt_vnd(value: Any) -> str:
    if isinstance(value, str):
        return value
    rounded = round(float(value or 0))
    formatted = f"{abs(rounded):,}".replace(",", ".")
    return f"-{formatted} ₫" if rounded < 0 else f"{formatted} ₫"


def fmt_qty(value: Any) -> str:
    if isinstance(value, str):
        return value
    num = round(float(value or 0), 3)
    if num.is_integer():
        return str(int(num))
    return f"{num:g}"


def make_layout(
    ctx: cairo.Context,
    text: str,
    font_str: str,
    width_pt: float = CONTENT_WIDTH_PT,
    align: Pango.Alignment = Pango.Alignment.LEFT,
) -> tuple[Pango.Layout, float, float]:
    layout = PangoCairo.create_layout(ctx)
    PangoCairo.context_set_resolution(layout.get_context(), 72.0)
    layout.set_font_description(Pango.FontDescription(font_str))
    layout.set_width(int(round(width_pt * Pango.SCALE)))
    layout.set_wrap(Pango.WrapMode.WORD_CHAR)
    layout.set_alignment(align)
    layout.set_text(text, -1)
    w_pango, h_pango = layout.get_size()
    return layout, w_pango / Pango.SCALE, h_pango / Pango.SCALE


def draw_text_block(
    ctx: cairo.Context,
    y: float,
    text: str,
    font_str: str,
    align: Pango.Alignment = Pango.Alignment.LEFT,
    width_pt: float = CONTENT_WIDTH_PT,
    x_pt: float = MARGIN_X_PT,
    gap_after: float = 1.5,
) -> float:
    layout, _, height = make_layout(ctx, text, font_str, width_pt, align)
    ctx.set_source_rgb(0.0, 0.0, 0.0)
    ctx.move_to(x_pt, y)
    PangoCairo.show_layout(ctx, layout)
    return y + height + gap_after


def draw_pair_row(
    ctx: cairo.Context,
    y: float,
    left_text: str,
    right_text: str,
    left_font: str = "DejaVu Sans 7.2",
    right_font: str = "DejaVu Sans 7.2",
    gap_after: float = 1.5,
) -> float:
    right_layout, right_w, right_h = make_layout(
        ctx, right_text, right_font, CONTENT_WIDTH_PT, Pango.Alignment.RIGHT
    )
    left_max_w = max(24.0, CONTENT_WIDTH_PT - right_w - 4.0)
    left_layout, _, left_h = make_layout(
        ctx, left_text, left_font, left_max_w, Pango.Alignment.LEFT
    )

    ctx.set_source_rgb(0.0, 0.0, 0.0)
    ctx.move_to(MARGIN_X_PT, y)
    PangoCairo.show_layout(ctx, left_layout)

    ctx.move_to(MARGIN_X_PT, y)
    PangoCairo.show_layout(ctx, right_layout)

    return y + max(left_h, right_h) + gap_after


def draw_dashed_divider(ctx: cairo.Context, y: float, pad_top: float = 2.0, pad_bottom: float = 3.0) -> float:
    line_y = y + pad_top
    ctx.save()
    ctx.set_source_rgb(0.0, 0.0, 0.0)
    ctx.set_line_width(0.6)
    ctx.set_dash([2.5, 2.0])
    ctx.move_to(MARGIN_X_PT, line_y)
    ctx.line_to(PAGE_WIDTH_PT - MARGIN_X_PT, line_y)
    ctx.stroke()
    ctx.restore()
    return line_y + pad_bottom


def render_receipt(ctx: cairo.Context, payload: dict[str, Any]) -> float:
    y = PADDING_Y_PT

    store_name = str(payload.get("store_name") or "TẠP HÓA").strip().upper()
    store_address = str(payload.get("store_address") or "").strip()
    store_phone = str(payload.get("store_phone") or "").strip()

    y = draw_text_block(ctx, y, store_name, "DejaVu Sans Bold 9.0", Pango.Alignment.CENTER, gap_after=1.0)
    if store_address:
        y = draw_text_block(ctx, y, store_address, "DejaVu Sans 7.0", Pango.Alignment.CENTER, gap_after=1.0)
    if store_phone:
        y = draw_text_block(ctx, y, f"ĐT: {store_phone}", "DejaVu Sans Bold 7.0", Pango.Alignment.CENTER, gap_after=1.0)

    y = draw_dashed_divider(ctx, y)

    order_code = str(payload.get("order_code") or "")
    created_at = str(payload.get("created_at_str") or payload.get("created_at") or "")
    customer_name = str(payload.get("customer_name") or "Khách lẻ")
    is_voided = bool(payload.get("is_voided") or payload.get("status") == "voided")

    y = draw_pair_row(ctx, y, "Số HĐ:", order_code, "DejaVu Sans 7.0", "DejaVu Sans Bold 7.0", gap_after=1.2)
    y = draw_pair_row(ctx, y, "Ngày:", created_at, "DejaVu Sans 7.0", "DejaVu Sans 7.0", gap_after=1.2)
    y = draw_pair_row(ctx, y, "Khách:", customer_name, "DejaVu Sans 7.0", "DejaVu Sans Bold 7.0", gap_after=1.2)
    if is_voided:
        y = draw_text_block(ctx, y + 0.5, "*** ĐƠN ĐÃ HỦY ***", "DejaVu Sans Bold 7.8", Pango.Alignment.CENTER, gap_after=1.5)

    y = draw_dashed_divider(ctx, y)

    for item in payload.get("items") or []:
        name = str(item.get("product_name") or "")
        qty_str = fmt_qty(item.get("qty") if "qty" in item else item.get("quantity", 0))
        unit_name = str(item.get("unit_name") or "")
        unit_price_str = fmt_vnd(item.get("unit_price", 0))
        line_total_str = fmt_vnd(item.get("line_total", 0))

        y = draw_text_block(ctx, y, name, "DejaVu Sans Bold 7.4", Pango.Alignment.LEFT, gap_after=0.5)
        detail_left = f"{qty_str} {unit_name} x {unit_price_str}".strip()
        y = draw_pair_row(ctx, y, detail_left, line_total_str, "DejaVu Sans 7.0", "DejaVu Sans Bold 7.0", gap_after=2.2)

    y = draw_dashed_divider(ctx, y, pad_top=1.0, pad_bottom=3.0)

    subtotal_val = payload.get("subtotal", 0)
    discount_val = payload.get("discount_amount", 0)
    total_val = payload.get("total", 0)
    paid_val = payload.get("paid_amount", 0)
    change_val = payload.get("change_amount", 0)
    debt_val = payload.get("debt_amount", 0)
    payment_method = str(payload.get("payment_method") or "cash")

    y = draw_pair_row(ctx, y, "Tạm tính:", fmt_vnd(subtotal_val), "DejaVu Sans 7.3", "DejaVu Sans 7.3", gap_after=1.2)
    if float(discount_val or 0) > 0:
        y = draw_pair_row(ctx, y, "Giảm giá:", f"-{fmt_vnd(discount_val)}", "DejaVu Sans 7.3", "DejaVu Sans 7.3", gap_after=1.2)

    y = draw_pair_row(
        ctx,
        y + 0.8,
        "TỔNG CỘNG:",
        fmt_vnd(total_val),
        "DejaVu Sans Bold 8.8",
        "DejaVu Sans Bold 8.8",
        gap_after=2.0,
    )

    paid_label = "Chuyển khoản:" if payment_method == "transfer" else "Tiền khách đưa:"
    y = draw_pair_row(ctx, y, paid_label, fmt_vnd(paid_val), "DejaVu Sans 7.3", "DejaVu Sans 7.3", gap_after=1.2)

    if float(change_val or 0) > 0:
        y = draw_pair_row(ctx, y, "Tiền thối lại:", fmt_vnd(change_val), "DejaVu Sans Bold 7.3", "DejaVu Sans Bold 7.3", gap_after=1.2)

    if float(debt_val or 0) > 0:
        y = draw_pair_row(ctx, y, "Ghi nợ:", fmt_vnd(debt_val), "DejaVu Sans Bold 7.3", "DejaVu Sans Bold 7.3", gap_after=1.2)

    qr_png_path = payload.get("qr_png_path")
    if qr_png_path and os.path.isfile(str(qr_png_path)):
        qr_surface = cairo.ImageSurface.create_from_png(str(qr_png_path))
        img_w = qr_surface.get_width()
        img_h = qr_surface.get_height()
        if img_w > 0 and img_h > 0:
            y += 3.0
            qr_x = (PAGE_WIDTH_PT - QR_SIZE_PT) / 2.0
            ctx.save()
            ctx.translate(qr_x, y)
            ctx.scale(QR_SIZE_PT / img_w, QR_SIZE_PT / img_h)
            ctx.set_source_surface(qr_surface, 0.0, 0.0)
            ctx.get_source().set_filter(cairo.FILTER_NEAREST)
            ctx.paint()
            ctx.restore()
            y += QR_SIZE_PT + 2.0
            y = draw_text_block(
                ctx,
                y,
                "Quét mã VietQR để thanh toán",
                "DejaVu Sans 6.8",
                Pango.Alignment.CENTER,
                gap_after=1.5,
            )

    y = draw_dashed_divider(ctx, y, pad_top=2.5, pad_bottom=3.0)

    footer = str(payload.get("receipt_footer") or "Cảm ơn quý khách!").strip()
    y = draw_text_block(ctx, y, footer, "DejaVu Sans Bold 7.2", Pango.Alignment.CENTER, gap_after=0.0)

    return y + PADDING_Y_PT


def main() -> int:
    if len(sys.argv) != 3:
        sys.stderr.write("Usage: render_k58.py <payload_json_path> <output_pdf_path>\n")
        return 1

    payload_path, output_pdf_path = sys.argv[1], sys.argv[2]
    with open(payload_path, "r", encoding="utf-8") as fh:
        payload = json.load(fh)

    measure_surface = cairo.RecordingSurface(cairo.CONTENT_COLOR_ALPHA, None)
    measure_ctx = cairo.Context(measure_surface)
    measured_height_pt = render_receipt(measure_ctx, payload)

    height_pt = max(1, int(math.ceil(measured_height_pt)))
    height_mm = max(1, int(math.ceil(height_pt * 25.4 / 72.0)))

    pdf_surface = cairo.PDFSurface(output_pdf_path, PAGE_WIDTH_PT, float(height_pt))
    pdf_ctx = cairo.Context(pdf_surface)
    pdf_ctx.set_source_rgb(1.0, 1.0, 1.0)
    pdf_ctx.paint()
    render_receipt(pdf_ctx, payload)
    pdf_surface.finish()

    sys.stdout.write(
        json.dumps(
            {
                "width_pt": PAGE_WIDTH_PT,
                "height_pt": height_pt,
                "height_mm": height_mm,
            }
        )
        + "\n"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
