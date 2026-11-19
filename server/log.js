function log(level, event, fields = {}){
  const record = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields });
  (level === "info" ? console.log : console.error)(record);
}

module.exports = { log };
