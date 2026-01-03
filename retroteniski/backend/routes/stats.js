const express = require("express");
const router = express.Router();
const pool = require("../db");
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

// Notes:
// - This endpoint must work across mixed DB schemas (older v12x and newer builds).
// - The admin UI expects: { totals: {...}, top_products: [...] }

async function tableExists(tableName) {
  const r = await pool.query(
    `SELECT EXISTS(
       SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name=$1
     ) AS ok`,
    [tableName]
  );
  return !!r.rows?.[0]?.ok;
}

async function getCols(tableName) {
  const r = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name=$1`,
    [tableName]
  );
  return new Set((r.rows || []).map((x) => x.column_name));
}

async function getColType(tableName, colName) {
  if (!colName) return null;
  const r = await pool.query(
    `SELECT data_type, udt_name
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name=$1 AND column_name=$2
     LIMIT 1`,
    [tableName, colName]
  );
  return r.rows?.[0] || null;
}

function isLikelyCentsColumn(colName) {
  return /cents/i.test(String(colName || ""));
}

function pickFirst(cols, candidates) {
  for (const c of candidates) if (cols.has(c)) return c;
  return null;
}

router.get("/", authRequired, adminOnly, async (req, res) => {
  // Never cache admin stats – avoids 304/empty-body issues and stale results.
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('Surrogate-Control', 'no-store');
  const debug =
    process.env.DEBUG_STATS === "1" ||
    (process.env.NODE_ENV && process.env.NODE_ENV !== "production");

  try {
    const ordersCols = await getCols("orders");
    const itemsCols = await getCols("order_items");
    const productsCols = (await tableExists("products")) ? await getCols("products") : new Set();

    const createdAtCol = pickFirst(ordersCols, ["created_at", "created", "createdAt"]);
    const statusCol = pickFirst(ordersCols, ["status"]);
    const paidCol = pickFirst(ordersCols, ["paid", "is_paid"]);
    const totalCentsCol = pickFirst(ordersCols, ["total_cents", "total_price", "total", "total_amount", "totalAmount"]);

    const qtyCol = pickFirst(itemsCols, ["qty", "quantity", "count"]);
    const unitPriceCol = pickFirst(itemsCols, ["unit_price_cents", "price_cents", "price", "unit_price"]);
    const itemNameCol = pickFirst(itemsCols, ["product_name", "name", "title"]);
    const itemProductIdCol = pickFirst(itemsCols, ["product_id", "productId"]);
    const itemOrderIdCol = pickFirst(itemsCols, ["order_id", "orderId"]);

    // Optional incorrect orders exclusion
    const hasIncorrect = await tableExists("incorrect_orders");
    const incorrectCols = hasIncorrect ? await getCols("incorrect_orders") : new Set();
    const incorrectOrderIdCol = pickFirst(incorrectCols, ["order_id", "orderId"]);

    const where = [];
    const joins = [];

    if (hasIncorrect && incorrectOrderIdCol) {
      joins.push(`LEFT JOIN incorrect_orders io ON io.${incorrectOrderIdCol} = o.id`);
      where.push(`io.${incorrectOrderIdCol} IS NULL`);
    }

    // Prefer excluding cancelled orders if we have status.
    if (statusCol) {
      where.push(`COALESCE(o.${statusCol}, '') NOT IN ('CANCELLED','CANCELED')`);
    }

    // For revenue: prefer paid/completed when available.
    const revenueWhere = [...where];
    if (paidCol) revenueWhere.push(`o.${paidCol} = true`);
    else if (statusCol) revenueWhere.push(`LOWER(o.${statusCol}) IN ('completed','complete','paid','shipped')`);

    const baseWhereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const revenueWhereSql = revenueWhere.length ? `WHERE ${revenueWhere.join(" AND ")}` : "";
    const joinsSql = joins.length ? joins.join(" ") : "";

    // Totals
    const qOrdersTotal = `SELECT COUNT(*)::int AS n FROM orders o ${joinsSql} ${baseWhereSql}`;
    const qOrdersToday = createdAtCol
      ? `SELECT COUNT(*)::int AS n FROM orders o ${joinsSql} ${baseWhereSql}${baseWhereSql ? " AND" : "WHERE"} o.${createdAtCol}::date = CURRENT_DATE`
      : `SELECT 0::int AS n`;

    // Revenue totals (in cents). If the total column is not in cents (older schemas), we still treat it as cents
    // because the whole project uses cents. This keeps output consistent.
    const qRevenueTotal = totalCentsCol
      ? `SELECT COALESCE(SUM(o.${totalCentsCol}),0)::bigint AS s FROM orders o ${joinsSql} ${revenueWhereSql}`
      : `SELECT 0::bigint AS s`;

    const qRevenue30d = (totalCentsCol && createdAtCol)
      ? `SELECT COALESCE(SUM(o.${totalCentsCol}),0)::bigint AS s
         FROM orders o ${joinsSql}
         ${revenueWhereSql}${revenueWhereSql ? " AND" : "WHERE"} o.${createdAtCol} >= NOW() - INTERVAL '30 days'`
      : `SELECT 0::bigint AS s`;

    const [rOT, rOD, rRT, rR30] = await Promise.all([
      pool.query(qOrdersTotal),
      pool.query(qOrdersToday),
      pool.query(qRevenueTotal),
      pool.query(qRevenue30d),
    ]);

    // Top products (from order_items)
    // Support mixed schemas:
    // - Newer: order_items has product_id
    // - Older: order_items may only have product_name/name (no product_id)
    // Also be defensive about price storage:
    // - Some builds store *_cents
    // - Others store currency units (numeric) -> convert to cents.
    let topProducts = [];
    if (itemOrderIdCol && qtyCol && (itemProductIdCol || itemNameCol)) {
      const prodNameExpr = (() => {
        if (itemNameCol) return `MAX(oi.${itemNameCol})`;
        const prodNameCol = pickFirst(productsCols, ["name", "title"]);
        if (prodNameCol) return `MAX(p.${prodNameCol})`;
        return `''`;
      })();

      const joinProducts = (() => {
        const prodIdCol = pickFirst(productsCols, ["id"]);
        if (prodIdCol) return `LEFT JOIN products p ON p.${prodIdCol} = oi.${itemProductIdCol}`;
        return "";
      })();

      // Price -> cents expression.
      // We parse as numeric from text to handle integer/numeric/text columns safely.
      const priceNumExpr = unitPriceCol
        ? `NULLIF(regexp_replace(oi.${unitPriceCol}::text, '[^0-9\\.-]', '', 'g'), '')::numeric`
        : `0::numeric`;

      const priceCentsExpr = unitPriceCol
        ? (isLikelyCentsColumn(unitPriceCol)
            ? `COALESCE(${priceNumExpr}, 0)`
            : `COALESCE(ROUND(${priceNumExpr} * 100), 0)`)
        : `0::numeric`;

      // Revenue expression: SUM(qty * unit_price_cents) as bigint.
      const revenueExpr = `COALESCE(SUM((oi.${qtyCol})::numeric * (${priceCentsExpr}))::bigint, 0)::bigint`;

      // Apply the same order filters (cancelled/incorrect/paid) by joining orders.
      const tpWhere = [...revenueWhere];
      const tpWhereSql = tpWhere.length ? `WHERE ${tpWhere.join(" AND ")}` : "";

      const groupIdExpr = itemProductIdCol ? `oi.${itemProductIdCol}` : `NULL`;
      const groupByExpr = itemProductIdCol ? `oi.${itemProductIdCol}` : `COALESCE(oi.${itemNameCol}, '')`;
      const selectNameExpr = itemProductIdCol ? prodNameExpr : `COALESCE(MAX(oi.${itemNameCol}), '')`;

      const qTop = `
        SELECT
          ${groupIdExpr} AS product_id,
          ${selectNameExpr} AS product_name,
          SUM(oi.${qtyCol})::int AS qty,
          ${revenueExpr} AS revenue_cents
        FROM order_items oi
        JOIN orders o ON o.id = oi.${itemOrderIdCol}
        ${itemProductIdCol ? joinProducts : ""}
        ${joinsSql}
        ${tpWhereSql}
        GROUP BY ${groupByExpr}
        ORDER BY qty DESC
        LIMIT 20
      `;

      const rTop = await pool.query(qTop);
      topProducts = (rTop.rows || []).map((x) => ({
        product_id: x.product_id,
        product_name: x.product_name || "",
        qty: Number(x.qty || 0),
        revenue_cents: Number(x.revenue_cents || 0),
      }));
    }

    res.json({
      totals: {
        orders_total: Number(rOT.rows?.[0]?.n || 0),
        orders_today: Number(rOD.rows?.[0]?.n || 0),
        revenue_total_cents: Number(rRT.rows?.[0]?.s || 0),
        revenue_30d_cents: Number(rR30.rows?.[0]?.s || 0),
      },
      top_products: topProducts,
    });
  } catch (err) {
    console.error("[stats] error:", err);
    if (debug) {
      return res.status(500).json({
        error: "server_error",
        detail: err?.message || String(err),
      });
    }
    res.status(500).json({ error: "server_error" });
  }
});

module.exports = router;
