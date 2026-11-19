const { DatabaseSync, backup } = require("node:sqlite");
const fs = require("node:fs/promises");
const path = require("node:path");
const { log } = require("./log");

async function backupDatabase(sourcePath, directory){
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  let outputDirectory;
  let destination;
  try {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    outputDirectory = await fs.mkdtemp(path.join(path.resolve(directory), "alt-backup-"));
    destination = path.join(outputDirectory, "store.sqlite");
    await backup(source, destination);
    await fs.chmod(destination, 0o600);
    const copy = new DatabaseSync(destination, { readOnly: true });
    try {
      if (copy.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("Invalid backup.");
    } finally {
      copy.close();
    }
    return destination;
  } catch (error){
    if (destination) await fs.rm(destination, { force: true }).catch(() => {});
    if (outputDirectory) await fs.rmdir(outputDirectory).catch(() => {});
    throw error;
  } finally {
    source.close();
  }
}

if (require.main === module){
  require("dotenv").config();
  const [directory, ...extra] = process.argv.slice(2);
  if (!directory || extra.length){
    log("error", "backup_usage", { usage: "node backup.js <backup-folder>" });
    process.exitCode = 1;
  } else {
    const source = process.env.DATABASE_PATH || path.join(__dirname, "payments.sqlite");
    backupDatabase(source, directory).then(() => log("info", "backup_complete")).catch(() => {
      log("error", "backup_failed");
      process.exitCode = 1;
    });
  }
}

module.exports = { backupDatabase };
