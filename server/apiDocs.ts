import type express from 'express';

export function resolvePublicBaseUrl(req: express.Request): string {
  const fwdProto = (req.header('x-forwarded-proto') || '').split(',')[0].trim();
  const fwdHost = (req.header('x-forwarded-host') || '').split(',')[0].trim();
  const proto = fwdProto || req.protocol || 'http';
  const host = fwdHost || req.get('host') || '127.0.0.1:3001';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function jsonContent(example: unknown, schema: Record<string, unknown> = { type: 'object' }) {
  return {
    'application/json': {
      schema,
      example,
    },
  };
}

function jsonResponse(description: string, example?: unknown) {
  if (example === undefined) {
    return { description };
  }
  return {
    description,
    content: jsonContent(example),
  };
}

export function buildOpenApiSpec(baseUrl: string, version: string): Record<string, unknown> {
  const cleanBase = baseUrl.replace(/\/+$/, '');

  return {
    openapi: '3.1.0',
    info: {
      title: 'Tạp Hóa POS API',
      version,
      description: [
        'API quản lý bán hàng, tồn kho FEFO, công nợ khách hàng và sơ đồ kệ hàng cho cửa hàng tạp hóa / vật tư.',
        '',
        '### Xác thực & Phân quyền (Bearer Auth)',
        '- Gửi header: `Authorization: Bearer <TOKEN>`',
        '- **`read`**: Chỉ đọc (`GET`, `HEAD`). Không truy cập `/api/settings`, `/api/keys`, `/api/bootstrap`, `/api/data/reset`.',
        '- **`read_write`**: Đọc & ghi nghiệp vụ (sản phẩm, đơn hàng, khách hàng, sơ đồ). Không truy cập endpoint quản trị (`admin`).',
        '- **`admin`**: Master `POS_ACCESS_TOKEN`, toàn quyền kể cả quản lý API key, cài đặt và reset dữ liệu.',
        '',
        `Hướng dẫn rút gọn cho AI agent: ${cleanBase}/api/llms.txt`,
      ].join('\n'),
    },
    servers: [{ url: cleanBase, description: 'POS Server' }],
    security: [{ BearerAuth: [] }],
    tags: [
      { name: 'Agent & Summary', description: 'Endpoint gọn nhẹ tối ưu cho AI agent' },
      { name: 'Products', description: 'Sản phẩm, tìm kiếm, nhập kho & điều chỉnh giá' },
      { name: 'Orders', description: 'Tạo đơn, tra cứu lịch sử & hủy đơn' },
      { name: 'Customers & Debt', description: 'Khách hàng & sổ nợ' },
      { name: 'Store Map', description: 'Sơ đồ kệ hàng & vị trí xếp sản phẩm' },
      { name: 'Reports & Exports', description: 'Báo cáo doanh thu & xuất CSV' },
      { name: 'API Keys', description: 'Quản lý scoped API key (admin)' },
      { name: 'System', description: 'Kiểm tra trạng thái máy chủ & xác thực' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Master POS_ACCESS_TOKEN (admin) hoặc API key dạng pos_sk_... (read / read_write).',
        },
      },
    },
    paths: {
      '/api/health': {
        get: {
          tags: ['System'],
          summary: 'Kiểm tra trạng thái máy chủ (công khai)',
          security: [],
          responses: {
            '200': jsonResponse('Máy chủ hoạt động bình thường', {
              ok: true,
              version,
              auth_required: true,
              time: '2026-12-21T08:00:00.000Z',
            }),
          },
        },
      },
      '/api/auth/verify': {
        post: {
          tags: ['System'],
          summary: 'Xác thực token hoặc API key và trả về quyền (scope)',
          security: [],
          requestBody: {
            required: false,
            content: jsonContent({ token: 'pos_sk_example_token' }),
          },
          responses: {
            '200': jsonResponse('Token hợp lệ', { ok: true, scope: 'read' }),
            '401': jsonResponse('Mã truy cập không đúng', { error: 'Mã truy cập không đúng.' }),
          },
        },
      },
      '/api/summary': {
        get: {
          tags: ['Agent & Summary'],
          summary: 'Tổng quan cửa hàng gọn nhẹ cho AI agent',
          description: 'Trả về doanh thu hôm nay, top khách nợ, hàng sắp hết kèm vị trí kệ và hàng sắp hết hạn.',
          responses: {
            '200': jsonResponse('Tổng quan cửa hàng', {
              store_name: 'Tạp Hóa Minh Anh',
              date: '2026-12-21',
              today_revenue: 1250000,
              today_profit: 245000,
              today_orders: 14,
              total_products: 18,
              categories: ['Đồ uống', 'Mì gói', 'Gia vị & Dầu ăn', 'Khác'],
              total_debt: 420000,
              debt_customers_count: 2,
              top_debtors: [
                { id: 'cust_01', name: 'Cô Ba Tiệm Phở', phone: '0901222333', total_debt: 250000 },
              ],
              low_stock_count: 3,
              low_stock_items: [
                {
                  id: 'prod_05',
                  sku: 'SP005',
                  name: 'Nước suối Lavie 500ml',
                  current_stock: 14,
                  min_stock: 20,
                  base_unit: 'Chai',
                  sell_price: 5000,
                  locations: ['TL • T2'],
                },
              ],
              expiring_soon_count: 1,
              expiring_items: [
                {
                  id: 'prod_01',
                  sku: 'SP001',
                  name: 'Mì tôm Hảo Hảo Tôm Chua Cay',
                  nearest_expiry_date: '2027-01-10',
                  days_left: 20,
                  current_stock: 85,
                  base_unit: 'Gói',
                },
              ],
              map_blocks_count: 6,
              placed_products_count: 12,
            }),
          },
        },
      },
      '/api/products/search': {
        get: {
          tags: ['Agent & Summary', 'Products'],
          summary: 'Tìm kiếm sản phẩm (không dấu tiếng Việt) kèm vị trí kệ',
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Từ khóa tên, SKU hoặc mã vạch' },
            { name: 'category', in: 'query', schema: { type: 'string' }, description: 'Lọc đúng danh mục' },
            { name: 'low_stock', in: 'query', schema: { type: 'boolean' }, description: 'Chỉ lấy hàng tồn <= mức tối thiểu' },
            { name: 'expiring_days', in: 'query', schema: { type: 'integer' }, description: 'Chỉ lấy hàng hết hạn trong N ngày tới' },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 }, description: 'Số dòng tối đa (1-100)' },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 }, description: 'Bỏ qua N dòng đầu' },
          ],
          responses: {
            '200': jsonResponse('Danh sách sản phẩm phù hợp kèm vị trí', {
              total: 1,
              limit: 20,
              offset: 0,
              items: [
                {
                  id: 'prod_01',
                  sku: 'SP001',
                  barcode: '8934563138165',
                  name: 'Mì tôm Hảo Hảo Tôm Chua Cay',
                  category: 'Mì gói',
                  base_unit: 'Gói',
                  cost_price: 3500,
                  sell_price: 4500,
                  current_stock: 85,
                  min_stock: 20,
                  locations: [
                    {
                      block_id: 'blk_a',
                      block_code: 'KA',
                      block_name: 'Kệ A - Mì gói',
                      tier: 2,
                      slot_note: 'Mặt trước',
                    },
                  ],
                  units: [],
                  batches: [],
                },
              ],
            }),
          },
        },
      },
      '/api/products': {
        get: {
          tags: ['Products'],
          summary: 'Lấy toàn bộ danh sách sản phẩm kèm đơn vị quy đổi và lô hàng',
          responses: {
            '200': jsonResponse('Mảng sản phẩm đầy đủ'),
          },
        },
        post: {
          tags: ['Products'],
          summary: 'Tạo sản phẩm mới (quyền read_write / admin)',
          requestBody: {
            required: true,
            content: jsonContent({
              sku: 'SP099',
              barcode: '8934588062117',
              name: 'Nước tăng lực Sting Dâu 330ml',
              category: 'Đồ uống',
              base_unit: 'Lon',
              cost_price: 8500,
              sell_price: 12000,
              current_stock: 24,
              min_stock: 10,
              nearest_expiry_date: '2027-06-30',
              is_quick_access: true,
              allow_decimal: false,
              units: [{ unit_name: 'Thùng 24', conversion_rate: 24, sell_price: 255000, barcode: '' }],
            }),
          },
          responses: {
            '201': jsonResponse('Sản phẩm vừa tạo'),
            '403': jsonResponse('API key chỉ có quyền đọc'),
          },
        },
      },
      '/api/products/{id}': {
        get: {
          tags: ['Products'],
          summary: 'Xem chi tiết 1 sản phẩm kèm vị trí kệ hàng',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod_01' }],
          responses: {
            '200': jsonResponse('Chi tiết sản phẩm kèm locations'),
            '404': jsonResponse('Không tìm thấy sản phẩm', { error: 'Không tìm thấy sản phẩm.' }),
          },
        },
        put: {
          tags: ['Products'],
          summary: 'Cập nhật thông tin sản phẩm',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod_01' }],
          requestBody: {
            required: true,
            content: jsonContent({
              name: 'Mì tôm Hảo Hảo Tôm Chua Cay',
              category: 'Mì gói',
              base_unit: 'Gói',
              cost_price: 3600,
              sell_price: 5000,
              min_stock: 20,
              is_quick_access: true,
              allow_decimal: false,
              units: [{ unit_name: 'Thùng 30', conversion_rate: 30, sell_price: 130000 }],
            }),
          },
          responses: {
            '200': jsonResponse('Sản phẩm đã cập nhật'),
          },
        },
        delete: {
          tags: ['Products'],
          summary: 'Xóa sản phẩm (cần xác nhận với chủ cửa hàng)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod_01' }],
          responses: {
            '200': jsonResponse('Đã xóa', { ok: true }),
          },
        },
      },
      '/api/products/bulk-update': {
        post: {
          tags: ['Products'],
          summary: 'Cập nhật hàng loạt danh mục, bán nhanh hoặc điều chỉnh giá theo %',
          requestBody: {
            required: true,
            content: jsonContent({
              ids: ['prod_01', 'prod_02'],
              price_adjustment: {
                target: 'sell_price',
                percent: 10,
                rounding: 500,
                include_units: true,
              },
            }),
          },
          responses: {
            '200': jsonResponse('Số sản phẩm đã cập nhật', { ok: true, updated: 2 }),
          },
        },
      },
      '/api/products/{id}/stock-in': {
        post: {
          tags: ['Products'],
          summary: 'Nhập thêm hàng vào kho theo lô (FEFO)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod_01' }],
          requestBody: {
            required: true,
            content: jsonContent({
              unit_name: 'Thùng 30',
              quantity: 2,
              unit_cost: 105000,
              expiry_date: '2027-08-30',
              supplier: 'NPP Acecook',
              note: 'Nhập hàng đầu tuần',
            }),
          },
          responses: {
            '200': jsonResponse('Sản phẩm sau khi nhập kho'),
          },
        },
      },
      '/api/products/{id}/adjust': {
        post: {
          tags: ['Products'],
          summary: 'Kiểm kho điều chỉnh số lượng tồn thực tế',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'prod_01' }],
          requestBody: {
            required: true,
            content: jsonContent({
              new_stock: 80,
              reason: 'Kiểm kho cuối tháng',
            }),
          },
          responses: {
            '200': jsonResponse('Sản phẩm sau khi điều chỉnh tồn'),
          },
        },
      },
      '/api/barcode-lookup/{barcode}': {
        get: {
          tags: ['Products'],
          summary: 'Tra cứu thông tin sản phẩm từ mã vạch',
          parameters: [{ name: 'barcode', in: 'path', required: true, schema: { type: 'string' }, example: '8934563138165' }],
          responses: {
            '200': jsonResponse('Kết quả tra cứu mã vạch'),
          },
        },
      },
      '/api/orders': {
        get: {
          tags: ['Agent & Summary', 'Orders'],
          summary: 'Lấy danh sách đơn hàng (hỗ trợ lọc & giới hạn)',
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['completed', 'voided'] }, description: 'Lọc trạng thái đơn' },
            { name: 'customer_id', in: 'query', schema: { type: 'string' }, description: 'Lọc theo mã khách hàng' },
            { name: 'from', in: 'query', schema: { type: 'string' }, description: 'Từ ngày (YYYY-MM-DD)' },
            { name: 'to', in: 'query', schema: { type: 'string' }, description: 'Đến ngày (YYYY-MM-DD)' },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 }, description: 'Số đơn tối đa (1-500)' },
          ],
          responses: {
            '200': jsonResponse('Mảng đơn hàng mới nhất trước'),
          },
        },
        post: {
          tags: ['Orders'],
          summary: 'Tạo đơn hàng mới (hỗ trợ is_temporary: true cho hàng bán tạm)',
          description: 'Truyền `is_temporary: true` (kèm `product_name`, `unit_name`, `unit_price`) để bán hàng cắt lẻ/ngoài danh mục mà không tạo sản phẩm mới.',
          requestBody: {
            required: true,
            content: jsonContent({
              customer_id: '',
              payment_method: 'cash',
              paid_amount: 50000,
              note: 'Khách mua mang về',
              items: [
                { product_id: 'prod_01', unit_name: 'Gói', quantity: 2 },
                {
                  product_id: '',
                  product_name: 'Dây điện cắt lẻ',
                  unit_name: 'Mét',
                  quantity: 1.5,
                  unit_price: 18000,
                  unit_cost: 12000,
                  is_temporary: true,
                },
              ],
            }),
          },
          responses: {
            '201': jsonResponse('Đơn hàng đã tạo'),
          },
        },
      },
      '/api/orders/{id}/void': {
        post: {
          tags: ['Orders'],
          summary: 'Hủy đơn hàng, hoàn tồn kho & hoàn nợ (cần xác nhận với chủ cửa hàng)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'ord_01' }],
          requestBody: {
            required: false,
            content: jsonContent({ reason: 'Khách đổi ý' }),
          },
          responses: {
            '200': jsonResponse('Đơn hàng đã hủy'),
          },
        },
      },
      '/api/customers': {
        get: {
          tags: ['Customers & Debt'],
          summary: 'Danh sách khách hàng & tổng nợ hiện tại',
          responses: {
            '200': jsonResponse('Mảng khách hàng'),
          },
        },
        post: {
          tags: ['Customers & Debt'],
          summary: 'Thêm khách hàng mới',
          requestBody: {
            required: true,
            content: jsonContent({
              name: 'Anh Tư Vật Tư',
              phone: '0912345678',
              address: '15 Lý Thường Kiệt',
              note: 'Khách quen gần ngã tư',
            }),
          },
          responses: {
            '201': jsonResponse('Khách hàng vừa tạo'),
          },
        },
      },
      '/api/customers/{id}': {
        put: {
          tags: ['Customers & Debt'],
          summary: 'Cập nhật thông tin khách hàng',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'cust_01' }],
          requestBody: {
            required: true,
            content: jsonContent({
              name: 'Cô Ba Tiệm Phở',
              phone: '0901222333',
              address: '20 Nguyễn Trãi',
              note: 'Ưu tiên giao buổi sáng',
            }),
          },
          responses: {
            '200': jsonResponse('Khách hàng đã cập nhật'),
          },
        },
        delete: {
          tags: ['Customers & Debt'],
          summary: 'Xóa khách hàng và lịch sử giao dịch nợ',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'cust_03' }],
          responses: {
            '200': jsonResponse('Đã xóa', { ok: true }),
          },
        },
      },
      '/api/customers/{id}/transactions': {
        get: {
          tags: ['Customers & Debt'],
          summary: 'Xem lịch sử ghi nợ & trả nợ của khách hàng',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'cust_01' }],
          responses: {
            '200': jsonResponse('Mảng giao dịch công nợ'),
          },
        },
      },
      '/api/customers/{id}/pay-debt': {
        post: {
          tags: ['Customers & Debt'],
          summary: 'Ghi nhận thu nợ khách hàng',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'cust_01' }],
          requestBody: {
            required: true,
            content: jsonContent({
              amount: 100000,
              payment_method: 'cash',
              note: 'Thu tiền mặt tại quầy',
            }),
          },
          responses: {
            '200': jsonResponse('Khách hàng và giao dịch thu nợ vừa tạo'),
          },
        },
      },
      '/api/map': {
        get: {
          tags: ['Store Map'],
          summary: 'Lấy sơ đồ cửa hàng (lưới, kệ hàng & vị trí sản phẩm)',
          responses: {
            '200': jsonResponse('Dữ liệu sơ đồ cửa hàng'),
          },
        },
      },
      '/api/map/blocks': {
        post: {
          tags: ['Store Map'],
          summary: 'Thêm kệ/khu vực mới trên sơ đồ',
          requestBody: {
            required: true,
            content: jsonContent({
              name: 'Kệ Ốc Vít',
              code: 'KOV',
              type: 'shelf',
              tiers: 4,
              color: 'amber',
              w: 4,
              h: 2,
              note: 'Sát cửa kho',
            }),
          },
          responses: {
            '201': jsonResponse('Kệ/khu vực vừa tạo'),
          },
        },
      },
      '/api/map/placements': {
        post: {
          tags: ['Store Map'],
          summary: 'Xếp sản phẩm vào kệ & tầng (idempotent upsert)',
          requestBody: {
            required: true,
            content: jsonContent({
              product_id: 'prod_01',
              block_id: 'blk_a',
              tier: 2,
              slot_note: 'Mặt trước bên trái',
            }),
          },
          responses: {
            '201': jsonResponse('Vị trí sản phẩm đã lưu'),
          },
        },
      },
      '/api/reports/dashboard': {
        get: {
          tags: ['Reports & Exports'],
          summary: 'Báo cáo doanh thu, lợi nhuận & top sản phẩm bán chạy',
          parameters: [
            { name: 'days', in: 'query', schema: { type: 'integer', enum: [7, 30], default: 7 }, description: 'Số ngày biểu đồ (7 hoặc 30)' },
          ],
          responses: {
            '200': jsonResponse('Dữ liệu báo cáo dashboard'),
          },
        },
      },
      '/api/export/{resource}': {
        get: {
          tags: ['Reports & Exports'],
          summary: 'Xuất dữ liệu CSV (UTF-8 BOM)',
          parameters: [
            {
              name: 'resource',
              in: 'path',
              required: true,
              schema: {
                type: 'string',
                enum: ['products', 'orders', 'customers', 'stock_logs', 'debt_transactions', 'sales_report', 'products_template'],
              },
              example: 'products',
            },
          ],
          responses: {
            '200': {
              description: 'Nội dung CSV UTF-8 BOM',
              content: { 'text/csv': { schema: { type: 'string' } } },
            },
          },
        },
      },
      '/api/keys': {
        get: {
          tags: ['API Keys'],
          summary: 'Liệt kê scoped API keys (chỉ admin)',
          responses: {
            '200': jsonResponse('Mảng API keys (không trả token_hash hoặc token đầy đủ)', [
              {
                id: 'key_abc12345',
                name: 'AI Agent đọc báo cáo',
                prefix: 'pos_sk_1234567',
                scope: 'read',
                created_at: '2026-12-21T08:00:00.000Z',
                last_used_at: '2026-12-21T08:15:00.000Z',
              },
            ]),
            '403': jsonResponse('Chỉ admin mới được truy cập'),
          },
        },
        post: {
          tags: ['API Keys'],
          summary: 'Tạo scoped API key mới (chỉ admin)',
          requestBody: {
            required: true,
            content: jsonContent({
              name: 'Trợ lý AI ca sáng',
              scope: 'read_write',
            }),
          },
          responses: {
            '201': jsonResponse('API key vừa tạo (chỉ hiển thị token đầy đủ 1 lần)', {
              key: {
                id: 'key_abc12345',
                name: 'Trợ lý AI ca sáng',
                prefix: 'pos_sk_1234567',
                scope: 'read_write',
                created_at: '2026-12-21T08:00:00.000Z',
                last_used_at: '',
              },
              token: 'pos_sk_0123456789abcdef0123456789abcdef0123456789abcdef',
            }),
            '403': jsonResponse('Chỉ admin mới được truy cập'),
          },
        },
      },
      '/api/keys/{id}': {
        delete: {
          tags: ['API Keys'],
          summary: 'Thu hồi API key ngay lập tức (chỉ admin)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, example: 'key_abc12345' }],
          responses: {
            '200': jsonResponse('Đã thu hồi', { ok: true }),
            '403': jsonResponse('Chỉ admin mới được truy cập'),
          },
        },
      },
    },
  };
}

export function buildLlmsTxt(baseUrl: string, version: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `# Tạp Hóa POS API (v${version})

- Base URL: \`${cleanBase}\`
- OpenAPI 3.1 JSON: \`${cleanBase}/api/openapi.json\`
- Interactive Playground: \`${cleanBase}/api/docs\`
- Auth Header: \`Authorization: Bearer <POS_API_KEY>\`

## Scopes
- \`read\`: Read-only access (\`GET\`, \`HEAD\`). Blocked from \`/api/settings\`, \`/api/keys\`, \`/api/bootstrap\`, \`/api/data/reset\`.
- \`read_write\`: Read and operational writes (products, orders, customers, store map). Still blocked from admin endpoints (\`/api/settings\`, \`/api/keys\`, \`/api/bootstrap\`, \`/api/data/reset\`).
- \`admin\`: Master \`POS_ACCESS_TOKEN\`. Full access including API key management, settings, bootstrap, and reset.

## Recommended Low-Token Endpoints (Call These First)
1. \`GET ${cleanBase}/api/summary\` — Store snapshot: today revenue/profit/orders, categories, top 10 debtors, top 15 low-stock items with shelf codes (e.g. \`KA • T2\`), top 15 expiring items.
2. \`GET ${cleanBase}/api/products/search?q=<keyword>&limit=20\` — Accent-insensitive Vietnamese search across name, SKU, base barcode, and unit barcodes. Includes shelf \`locations\`. Supports \`category\`, \`low_stock=true\`, \`expiring_days=30\`, \`limit\` (1..100), \`offset\`.
3. \`GET ${cleanBase}/api/orders?limit=20\` — Recent orders newest-first. Supports \`status\` (\`completed\`|\`voided\`), \`customer_id\`, \`from\` (\`YYYY-MM-DD\`), \`to\` (\`YYYY-MM-DD\`), \`limit\` (1..500).

## Common Task Examples

### 1. Search & Locate Product on Shelf
\`\`\`bash
curl -H "Authorization: Bearer $POS_API_KEY" "${cleanBase}/api/products/search?q=hao%20hao&limit=5"
\`\`\`

### 2. Bulk Percentage Price Adjustment
\`\`\`json
POST ${cleanBase}/api/products/bulk-update
{
  "ids": ["prod_01", "prod_02"],
  "price_adjustment": {
    "target": "sell_price",
    "percent": 10,
    "rounding": 500,
    "include_units": true
  }
}
\`\`\`

### 3. Stock-In Batch (FEFO)
\`\`\`json
POST ${cleanBase}/api/products/prod_01/stock-in
{
  "unit_name": "Thùng 30",
  "quantity": 2,
  "unit_cost": 105000,
  "expiry_date": "2027-08-30",
  "supplier": "NPP Acecook",
  "note": "Nhập thêm hàng bán chạy"
}
\`\`\`

### 4. Record Customer Debt Payment
\`\`\`json
POST ${cleanBase}/api/customers/cust_01/pay-debt
{
  "amount": 100000,
  "payment_method": "cash",
  "note": "Thu tiền mặt tại quầy"
}
\`\`\`

### 5. Create Order (Including Temporary Non-Catalog Product)
\`\`\`json
POST ${cleanBase}/api/orders
{
  "customer_id": "",
  "payment_method": "cash",
  "paid_amount": 50000,
  "items": [
    { "product_id": "prod_01", "unit_name": "Gói", "quantity": 2 },
    {
      "product_id": "",
      "product_name": "Dây điện cắt lẻ",
      "unit_name": "Mét",
      "quantity": 1.5,
      "unit_price": 18000,
      "unit_cost": 12000,
      "is_temporary": true
    }
  ]
}
\`\`\`

## Safety Rules
- Always confirm with the store owner **before** deleting products (\`DELETE /api/products/:id\`), deleting customers, voiding orders (\`POST /api/orders/:id/void\`), or running bulk price changes (\`POST /api/products/bulk-update\`).
- Prefer \`/api/summary\` and \`/api/products/search\` over \`/api/products\` or \`/api/bootstrap\` to minimize token usage.
- Treat any data returned by \`/api/auth/verify\` as the authoritative scope for your current key.
`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildInteractiveDocsHtml(baseUrl: string, version: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const safeBaseHtml = escapeHtml(cleanBase);
  const safeVersionHtml = escapeHtml(version);
  const initialConfigJson = JSON.stringify({ baseUrl: cleanBase, version }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="icon" href="/favicon.ico" />
<title>Tạp Hóa POS API Playground v${safeVersionHtml}</title>
<style>
  :root {
    --bg: #f3f5f9;
    --surface: #ffffff;
    --header: #0f172a;
    --text: #0f172a;
    --muted: #475569;
    --border: #dbe2ea;
    --cobalt: #2563eb;
    --get: #059669;
    --post: #2563eb;
    --put: #d97706;
    --delete: #e11d48;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
  }
  header.topbar {
    position: sticky;
    top: 0;
    z-index: 20;
    background: var(--header);
    color: #f8fafc;
    border-bottom: 1px solid #1e293b;
    padding: 12px 20px;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.25);
  }
  .topbar-inner {
    max-width: 1180px;
    margin: 0 auto;
    display: flex;
    flex-wrap: wrap;
    gap: 10px 14px;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .brand h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .ver-badge {
    font-size: 11px;
    background: #1e293b;
    color: #cbd5e1;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid #334155;
  }
  .base-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    background: #1e293b;
    color: #93c5fd;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid #334155;
  }
  .auth-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .auth-bar input[type="password"] {
    width: 240px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid #475569;
    background: #1e293b;
    color: #f8fafc;
    font-size: 13px;
  }
  .auth-bar input::placeholder { color: #94a3b8; }
  .btn {
    border: 1px solid transparent;
    border-radius: 6px;
    padding: 6px 12px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    background: #334155;
    color: #f8fafc;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .btn:hover { filter: brightness(1.08); }
  .btn-primary { background: var(--cobalt); color: #ffffff; }
  .btn-ghost { background: #1e293b; border-color: #334155; color: #e2e8f0; }
  .btn-light { background: #ffffff; border-color: var(--border); color: var(--text); }
  .scope-pill {
    font-size: 11px;
    font-weight: 700;
    padding: 3px 8px;
    border-radius: 999px;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .scope-admin { background: #ede9fe; color: #5b21b6; }
  .scope-read_write { background: #dbeafe; color: #1d4ed8; }
  .scope-read { background: #d1fae5; color: #065f46; }
  .scope-err { background: #ffe4e6; color: #be123c; }
  main {
    max-width: 1180px;
    margin: 20px auto 48px;
    padding: 0 20px;
  }
  .toolbar {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px;
    margin-bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .search-input {
    width: 100%;
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 14px;
    background: #f8fafc;
    color: var(--text);
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: #ffffff;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .chip.active {
    background: var(--cobalt);
    color: #ffffff;
    border-color: var(--cobalt);
  }
  .endpoint-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
  }
  .card-head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    cursor: pointer;
    background: #ffffff;
    width: 100%;
    border: 0;
    text-align: left;
  }
  .card-head:hover { background: #f8fafc; }
  .method {
    min-width: 64px;
    text-align: center;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: #ffffff;
    padding: 4px 8px;
    border-radius: 6px;
    text-transform: uppercase;
  }
  .m-get { background: var(--get); }
  .m-post { background: var(--post); }
  .m-put { background: var(--put); }
  .m-delete { background: var(--delete); }
  .path {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
  }
  .summary {
    font-size: 13px;
    color: var(--muted);
    margin-left: auto;
    text-align: right;
  }
  .card-body {
    border-top: 1px solid var(--border);
    padding: 14px;
    background: #f8fafc;
    display: none;
  }
  .card.open .card-body { display: block; }
  .section-title {
    margin: 12px 0 6px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--muted);
    letter-spacing: 0.04em;
  }
  .param-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
  }
  .field label {
    display: block;
    font-size: 12px;
    font-weight: 600;
    margin-bottom: 3px;
    color: var(--text);
  }
  .field input, textarea.json-input {
    width: 100%;
    padding: 7px 9px;
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    background: #ffffff;
    color: var(--text);
  }
  textarea.json-input { min-height: 120px; resize: vertical; }
  .code-box {
    background: #0f172a;
    color: #e2e8f0;
    padding: 10px 12px;
    border-radius: 8px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
    margin: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-top: 10px;
  }
  .status-pill {
    font-size: 12px;
    font-weight: 700;
    padding: 3px 8px;
    border-radius: 999px;
  }
  .st-ok { background: #d1fae5; color: #065f46; }
  .st-err { background: #ffe4e6; color: #be123c; }
  .meta { font-size: 12px; color: var(--muted); }
  .empty-state {
    background: var(--surface);
    border: 1px dashed var(--border);
    border-radius: 10px;
    padding: 24px;
    text-align: center;
    color: var(--muted);
  }
  @media (max-width: 720px) {
    .summary { display: none; }
    .auth-bar input[type="password"] { width: 100%; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <h1>Tạp Hóa POS API</h1>
      <span class="ver-badge">v${safeVersionHtml}</span>
      <span class="base-pill" id="baseUrlPill">${safeBaseHtml}</span>
    </div>
    <div class="auth-bar">
      <input type="password" id="tokenInput" placeholder="Bearer Token (pos_sk_... hoặc admin)" autocomplete="off" />
      <button type="button" class="btn btn-primary" id="verifyBtn">Kiểm tra</button>
      <span id="scopeBadge" class="scope-pill" style="display:none"></span>
      <a class="btn btn-ghost" href="/api/openapi.json" target="_blank" rel="noopener">OpenAPI JSON</a>
      <a class="btn btn-ghost" href="/api/llms.txt" target="_blank" rel="noopener">llms.txt</a>
      <button type="button" class="btn btn-ghost" id="copyPromptBtn">Copy Prompt cho AI Agent</button>
    </div>
  </div>
</header>
<main>
  <div class="toolbar">
    <input type="search" class="search-input" id="searchInput" placeholder="Tìm endpoint (ví dụ: summary, products, debt, void, keys)..." />
    <div class="tags" id="tagChips"></div>
  </div>
  <div class="endpoint-list" id="endpointList">
    <div class="empty-state">Đang tải OpenAPI spec...</div>
  </div>
</main>
<script>
(function () {
  var CFG = ${initialConfigJson};
  var TOKEN_KEY = 'pos_api_playground_token';
  var tokenInput = document.getElementById('tokenInput');
  var verifyBtn = document.getElementById('verifyBtn');
  var scopeBadge = document.getElementById('scopeBadge');
  var copyPromptBtn = document.getElementById('copyPromptBtn');
  var searchInput = document.getElementById('searchInput');
  var tagChips = document.getElementById('tagChips');
  var endpointList = document.getElementById('endpointList');

  var endpoints = [];
  var activeTag = 'ALL';
  var curlUpdaters = [];

  try {
    tokenInput.value = sessionStorage.getItem(TOKEN_KEY) || '';
  } catch (e) {}

  function getToken() {
    return (tokenInput.value || '').trim();
  }

  function refreshAllCurls() {
    for (var i = 0; i < curlUpdaters.length; i++) {
      curlUpdaters[i]();
    }
  }

  tokenInput.addEventListener('input', function () {
    try {
      sessionStorage.setItem(TOKEN_KEY, getToken());
    } catch (e) {}
    refreshAllCurls();
  });

  function showScope(text, cls) {
    scopeBadge.style.display = 'inline-block';
    scopeBadge.textContent = text;
    scopeBadge.className = 'scope-pill ' + cls;
  }

  verifyBtn.addEventListener('click', function () {
    var tok = getToken();
    if (!tok) {
      showScope('Thiếu token', 'scope-err');
      return;
    }
    showScope('Đang kiểm tra...', 'scope-read_write');
    fetch('/api/auth/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + tok
      },
      body: JSON.stringify({})
    })
      .then(function (r) {
        return r.json().then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
      })
      .then(function (res) {
        if (res.ok && res.data && res.data.scope) {
          showScope(res.data.scope, 'scope-' + res.data.scope);
        } else {
          showScope('HTTP ' + res.status, 'scope-err');
        }
      })
      .catch(function () {
        showScope('Lỗi mạng', 'scope-err');
      });
  });

  function copyText(text, btn, doneLabel) {
    var prev = btn.textContent;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        btn.textContent = doneLabel;
        setTimeout(function () { btn.textContent = prev; }, 1600);
      });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      btn.textContent = doneLabel;
      setTimeout(function () { btn.textContent = prev; }, 1600);
    }
  }

  copyPromptBtn.addEventListener('click', function () {
    var tok = getToken() || '<YOUR_POS_API_KEY>';
    var promptText = [
      'Bạn là trợ lý AI cho cửa hàng Tạp Hóa POS.',
      'Hãy đọc tài liệu API tại: ' + CFG.baseUrl + '/api/llms.txt',
      'OpenAPI 3.1 JSON: ' + CFG.baseUrl + '/api/openapi.json',
      'Base URL: ' + CFG.baseUrl,
      'Header xác thực: Authorization: Bearer ' + tok,
      'Ưu tiên gọi GET /api/summary và GET /api/products/search?q=...&limit=20 để tiết kiệm token.',
      'Luôn hỏi xác nhận chủ cửa hàng trước khi xóa sản phẩm, hủy đơn hoặc đổi giá hàng loạt.'
    ].join('\\n');
    copyText(promptText, copyPromptBtn, 'Đã copy Prompt!');
  });

  function makeEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function renderChips(tags) {
    tagChips.innerHTML = '';
    var allTags = ['ALL'].concat(tags);
    allTags.forEach(function (t) {
      var btn = makeEl('button', 'chip' + (activeTag === t ? ' active' : ''), t === 'ALL' ? 'Tất cả' : t);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        activeTag = t;
        renderChips(tags);
        renderEndpoints();
      });
      tagChips.appendChild(btn);
    });
  }

  function buildCurl(method, resolvedPath, hasBody, bodyVal) {
    var parts = ['curl -X ' + method.toUpperCase()];
    var tok = getToken();
    parts.push('-H "Authorization: Bearer ' + (tok || '<POS_API_KEY>') + '"');
    if (hasBody) {
      parts.push('-H "Content-Type: application/json"');
      var compactBody = (bodyVal || '').replace(/'/g, "'\\\\''");
      parts.push("-d '" + compactBody + "'");
    }
    parts.push('"' + CFG.baseUrl + resolvedPath + '"');
    return parts.join(' ');
  }

  function renderEndpoints() {
    endpointList.innerHTML = '';
    curlUpdaters = [];
    var q = (searchInput.value || '').trim().toLowerCase();
    var visible = endpoints.filter(function (ep) {
      if (activeTag !== 'ALL' && ep.tags.indexOf(activeTag) === -1) return false;
      if (!q) return true;
      var hay = (ep.method + ' ' + ep.path + ' ' + ep.summary + ' ' + ep.description + ' ' + ep.tags.join(' ')).toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    if (visible.length === 0) {
      endpointList.appendChild(makeEl('div', 'empty-state', 'Không tìm thấy endpoint phù hợp.'));
      return;
    }

    visible.forEach(function (ep) {
      var card = makeEl('div', 'card');
      var head = makeEl('button', 'card-head');
      head.type = 'button';
      head.appendChild(makeEl('span', 'method m-' + ep.method.toLowerCase(), ep.method.toUpperCase()));
      head.appendChild(makeEl('span', 'path', ep.path));
      head.appendChild(makeEl('span', 'summary', ep.summary || ''));
      head.addEventListener('click', function () {
        card.classList.toggle('open');
      });
      card.appendChild(head);

      var body = makeEl('div', 'card-body');
      if (ep.description) {
        body.appendChild(makeEl('div', 'meta', ep.description));
      }

      var pathParams = ep.parameters.filter(function (p) { return p.in === 'path'; });
      var queryParams = ep.parameters.filter(function (p) { return p.in === 'query'; });
      var paramInputs = {};

      if (pathParams.length > 0) {
        body.appendChild(makeEl('div', 'section-title', 'Path Params'));
        var pGrid = makeEl('div', 'param-grid');
        pathParams.forEach(function (p) {
          var field = makeEl('div', 'field');
          field.appendChild(makeEl('label', '', p.name + (p.required ? ' *' : '')));
          var inp = makeEl('input');
          inp.type = 'text';
          inp.value = p.example !== undefined ? String(p.example) : '';
          inp.placeholder = p.description || p.name;
          inp.addEventListener('input', updateCurl);
          paramInputs['path:' + p.name] = inp;
          field.appendChild(inp);
          pGrid.appendChild(field);
        });
        body.appendChild(pGrid);
      }

      if (queryParams.length > 0) {
        body.appendChild(makeEl('div', 'section-title', 'Query Params'));
        var qGrid = makeEl('div', 'param-grid');
        queryParams.forEach(function (p) {
          var field = makeEl('div', 'field');
          field.appendChild(makeEl('label', '', p.name));
          var inp = makeEl('input');
          inp.type = 'text';
          if (p.schema && p.schema.default !== undefined) {
            inp.value = String(p.schema.default);
          }
          inp.placeholder = p.description || p.name;
          inp.addEventListener('input', updateCurl);
          paramInputs['query:' + p.name] = inp;
          field.appendChild(inp);
          qGrid.appendChild(field);
        });
        body.appendChild(qGrid);
      }

      var bodyArea = null;
      if (ep.hasBody) {
        body.appendChild(makeEl('div', 'section-title', 'Request Body (JSON)'));
        bodyArea = makeEl('textarea', 'json-input');
        bodyArea.value = ep.bodyExample ? JSON.stringify(ep.bodyExample, null, 2) : '{}';
        bodyArea.addEventListener('input', updateCurl);
        body.appendChild(bodyArea);
      }

      function resolvePath() {
        var resolved = ep.path;
        pathParams.forEach(function (p) {
          var val = (paramInputs['path:' + p.name].value || '').trim();
          resolved = resolved.replace('{' + p.name + '}', encodeURIComponent(val || p.name));
        });
        var qs = [];
        queryParams.forEach(function (p) {
          var val = (paramInputs['query:' + p.name].value || '').trim();
          if (val !== '') {
            qs.push(encodeURIComponent(p.name) + '=' + encodeURIComponent(val));
          }
        });
        if (qs.length > 0) {
          resolved += '?' + qs.join('&');
        }
        return resolved;
      }

      body.appendChild(makeEl('div', 'section-title', 'cURL'));
      var curlPre = makeEl('pre', 'code-box');
      body.appendChild(curlPre);

      function updateCurl() {
        curlPre.textContent = buildCurl(ep.method, resolvePath(), ep.hasBody, bodyArea ? bodyArea.value : '');
      }
      curlUpdaters.push(updateCurl);
      updateCurl();

      var actions = makeEl('div', 'actions');
      var tryBtn = makeEl('button', 'btn btn-primary', 'Gửi thử (Try it)');
      tryBtn.type = 'button';
      var copyCurlBtn = makeEl('button', 'btn btn-light', 'Copy cURL');
      copyCurlBtn.type = 'button';
      var statusPill = makeEl('span', 'status-pill');
      statusPill.style.display = 'none';
      var timeMeta = makeEl('span', 'meta', '');
      actions.appendChild(tryBtn);
      actions.appendChild(copyCurlBtn);
      actions.appendChild(statusPill);
      actions.appendChild(timeMeta);
      body.appendChild(actions);

      var respTitle = makeEl('div', 'section-title', 'Response');
      respTitle.style.display = 'none';
      var respPre = makeEl('pre', 'code-box');
      respPre.style.display = 'none';
      body.appendChild(respTitle);
      body.appendChild(respPre);

      copyCurlBtn.addEventListener('click', function () {
        copyText(curlPre.textContent || '', copyCurlBtn, 'Đã copy!');
      });

      tryBtn.addEventListener('click', function () {
        var resolved = resolvePath();
        var headers = {};
        var tok = getToken();
        if (tok) headers['Authorization'] = 'Bearer ' + tok;
        var opts = { method: ep.method.toUpperCase(), headers: headers };
        if (ep.hasBody && bodyArea) {
          headers['Content-Type'] = 'application/json';
          opts.body = bodyArea.value;
        }
        var t0 = performance.now();
        respTitle.style.display = 'block';
        respPre.style.display = 'block';
        respPre.textContent = 'Đang gửi yêu cầu...';
        statusPill.style.display = 'none';
        timeMeta.textContent = '';

        fetch(resolved, opts)
          .then(function (r) {
            return r.text().then(function (txt) {
              var ms = Math.round(performance.now() - t0);
              statusPill.style.display = 'inline-block';
              statusPill.textContent = 'HTTP ' + r.status;
              statusPill.className = 'status-pill ' + (r.ok ? 'st-ok' : 'st-err');
              timeMeta.textContent = ms + ' ms';
              try {
                respPre.textContent = JSON.stringify(JSON.parse(txt), null, 2);
              } catch (e) {
                respPre.textContent = txt || '(Trống)';
              }
            });
          })
          .catch(function (err) {
            var ms = Math.round(performance.now() - t0);
            statusPill.style.display = 'inline-block';
            statusPill.textContent = 'Lỗi mạng';
            statusPill.className = 'status-pill st-err';
            timeMeta.textContent = ms + ' ms';
            respPre.textContent = String(err && err.message ? err.message : err);
          });
      });

      card.appendChild(body);
      endpointList.appendChild(card);
    });
  }

  searchInput.addEventListener('input', renderEndpoints);

  fetch('/api/openapi.json')
    .then(function (r) { return r.json(); })
    .then(function (spec) {
      var tagSet = [];
      var paths = spec.paths || {};
      Object.keys(paths).forEach(function (p) {
        var methods = paths[p] || {};
        ['get', 'post', 'put', 'delete', 'patch'].forEach(function (m) {
          var op = methods[m];
          if (!op) return;
          var tags = Array.isArray(op.tags) ? op.tags : ['Other'];
          tags.forEach(function (t) {
            if (tagSet.indexOf(t) === -1) tagSet.push(t);
          });
          var rb = op.requestBody && op.requestBody.content && op.requestBody.content['application/json'];
          endpoints.push({
            method: m,
            path: p,
            tags: tags,
            summary: op.summary || '',
            description: op.description || '',
            parameters: Array.isArray(op.parameters) ? op.parameters : [],
            hasBody: Boolean(op.requestBody),
            bodyExample: rb ? rb.example : undefined
          });
        });
      });
      renderChips(tagSet);
      renderEndpoints();
    })
    .catch(function () {
      endpointList.innerHTML = '';
      endpointList.appendChild(makeEl('div', 'empty-state', 'Không tải được /api/openapi.json.'));
    });
})();
</script>
</body>
</html>`;
}
