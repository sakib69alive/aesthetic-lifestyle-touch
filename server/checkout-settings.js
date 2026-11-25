const { db } = require("./db");
const wallets = ["bkash", "nagad", "rocket"];

db.exec(`
  CREATE TABLE IF NOT EXISTS checkout_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    settings TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wallet_payments (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    provider TEXT NOT NULL,
    reference TEXT NOT NULL,
    recipient TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','verified','rejected')),
    reviewed_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS wallet_references_active
    ON wallet_payments(provider, reference) WHERE status IN ('pending','verified');
`);

if (!db.prepare("PRAGMA table_info(wallet_payments)").all().some(column => column.name === "sender")){
  db.exec("ALTER TABLE wallet_payments ADD COLUMN sender TEXT");   // the number the customer paid from
}

const defaults = {
  deliveryMethods: [
    { id: "standard", label: "Standard Delivery", eta: "3-5 business days", etaDays: 5, priceDhaka: 60, priceOutside: 120, enabled: true },
    { id: "express", label: "Express Delivery", eta: "1-2 business days", etaDays: 2, priceDhaka: 120, priceOutside: 200, enabled: true },
    { id: "pickup", label: "Store Pickup", eta: "We will contact you to arrange pickup", etaDays: 2, priceDhaka: 0, priceOutside: 0, enabled: true },
  ],
  freeShippingThreshold: 15000,
  walletNumbers: { bkash: "", nagad: "", rocket: "" },
  /* which ways to pay the website offers. wallet = customer sends money to your bKash/Nagad/Rocket number and gives
     the transaction ID + the number they paid from (you check it by hand). online = the hosted payment page
     (card / bKash / Nagad / Rocket, confirmed automatically). Turn each on or off in Admin > Settings. */
  paymentMethods: { cod: true, online: true, wallet: true },
  returnsEnabled: false,   // returns are OFF until the owner turns them on in Admin > Settings
};
db.prepare("INSERT OR IGNORE INTO checkout_settings VALUES (1,?)").run(JSON.stringify(defaults));

function checkoutSettings(){
  const settings = JSON.parse(db.prepare("SELECT settings FROM checkout_settings WHERE id = 1").get().settings);
  settings.paymentMethods = { ...defaults.paymentMethods, ...(settings.paymentMethods || {}) };
  settings.returnsEnabled = settings.returnsEnabled === true;   // older saved settings have no flag: treat as off
  return settings;
}

function saveCheckoutSettings(settings){
  db.prepare("UPDATE checkout_settings SET settings = ? WHERE id = 1").run(JSON.stringify(settings));
}

module.exports = { checkoutSettings, saveCheckoutSettings, wallets };
