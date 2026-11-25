const { db } = require("./db");
const { requireInput, field } = require("./store");
const { editableMetadata } = require("./product-fields");
function amount(value, label){
  requireInput(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000000 &&
    Number(value.toFixed(2)) === value, "Invalid " + label + ".");
  return Math.round(value * 100);
}

function productFields(body, current){
  const values = { ...current, ...body };
  const name = field(values.name, 160, "product name");
  const price = amount(values.price, "price");
  const sale = values.salePrice == null ? null : amount(values.salePrice, "sale price");
  requireInput(price > 0 && (sale === null || (sale > 0 && sale <= price)), "Invalid price.");
  requireInput(Number.isSafeInteger(values.stock) && values.stock >= 0 && values.stock <= 1000000, "Invalid stock.");
  requireInput(typeof values.enabled === "boolean", "Invalid product visibility.");
  const variants = key => {
    requireInput(Array.isArray(values[key]) && values[key].length <= 30, "Invalid " + key + ".");
    return JSON.stringify([...new Set(values[key].map(value => field(value, 40, key)))]);
  };
  const metadata = JSON.stringify({ ...editableMetadata(values, requireInput, field), rating: current.rating ?? 0, reviews: current.reviews ?? 0 });
  return { metadata, name, price, sale, stock: values.stock, enabled: Number(values.enabled), colors: variants("colors"), sizes: variants("sizes") };
}

function insertProduct(body){
  const product = productFields(body, { enabled: true, colors: [], sizes: [] });
  const created = db.prepare("INSERT INTO products(name,price,sale_price,colors,sizes,enabled,metadata) VALUES (?,?,?,?,?,?,?)")
    .run(product.name,product.price,product.sale,product.colors,product.sizes,product.enabled,product.metadata);
  db.prepare("INSERT INTO inventory VALUES (?,?)").run(created.lastInsertRowid,product.stock);
  return created.lastInsertRowid;
}
module.exports = { amount, productFields, insertProduct };
