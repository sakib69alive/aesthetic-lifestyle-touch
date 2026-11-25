function imageUrl(value, requireInput){
  // a photo uploaded through the admin panel (see routes/site-content.js) is kept as a path on this API
  if (typeof value === "string" && /^\/api\/media\/[a-f0-9]{32}$/.test(value)) return value;
  let url;
  try { url = new URL(value); } catch {}
  requireInput(typeof value === "string" && value.length <= 2048 &&
    /^https:\/\//i.test(value) && url?.protocol === "https:" && !url.username && !url.password, "Invalid HTTPS image URL.");
  return url.href;
}

function catalogText(value){
  // Older storefront templates interpolate catalog fields into HTML and attributes.
  return value.replace(/[<>"]/g, character => ({ "<": "\u2039", ">": "\u203a", '"': "\u201d" })[character]);
}

function publicCatalogText(product){
  return {
    ...product, name: catalogText(product.name), brand: catalogText(product.brand), desc: catalogText(product.desc),
    badge: product.badge ? catalogText(product.badge) : null,
    sizes: product.sizes.filter(value => !/[<>"]/.test(value)), colors: product.colors.filter(value => /^#[a-f0-9]{6}$/i.test(value)),
    specs: Object.fromEntries(Object.entries(product.specs).map(([key, value]) => [catalogText(key), catalogText(value)])),
  };
}

function editableMetadata(values, requireInput, field){
  const list = (value, max, convert, label) => {
    requireInput(Array.isArray(value) && value.length <= max, "Invalid " + label + ".");
    return [...new Set(value.map(convert))];
  };
  let features;
  if (values.features != null){
    requireInput(Array.isArray(values.features) && values.features.length <= 12, "Invalid feature cards.");
    features = values.features.map(card => {
      requireInput(card && ["Box", "Clock", "Heart", "Delivery", "Shield", "Star"].includes(card.icon), "Invalid feature icon.");
      return { icon: card.icon, title: field(card.title, 100, "feature title"), text: field(card.text, 400, "feature description") };
    });
  }
  const specs = values.specs ?? {};
  requireInput(typeof specs === "object" && !Array.isArray(specs) && Object.keys(specs).length <= 24, "Invalid specs.");
  return {
    ...(features ? { features } : {}),
    brand: field(values.brand, 120, "brand", true),
    img: values.img == null || values.img === "" ? null : imageUrl(values.img, requireInput),
    gallery: list(values.gallery ?? [], 12, url => imageUrl(url, requireInput), "gallery"),
    desc: field(values.desc, 5000, "description", true),
    tags: list(values.tags ?? [], 20, tag => {
      requireInput(typeof tag === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag) && tag.length <= 40, "Invalid tag.");
      return tag;
    }, "tags"),
    badge: field(values.badge, 48, "badge", true) || null,
    specs: Object.fromEntries(Object.entries(specs).map(([key, value]) =>
      [field(key, 64, "spec label"), field(value, 300, "spec value")])),
  };
}

function readMetadata(row){
  return { brand: "", img: null, gallery: [], desc: "", tags: [], badge: null, specs: {}, rating: 0, reviews: 0, ...JSON.parse(row.metadata || "{}") };
}

module.exports = { editableMetadata, readMetadata, imageUrl, publicCatalogText };
