// Service Registry (in memory). Each service publishes its address, version,
// contract and SLA at start-up; consumers look a service up by name.
const services = new Map();

module.exports = {
  register(entry) {
    services.set(entry.name, Object.freeze(entry));
  },
  discover(name) {
    const entry = services.get(name);
    if (!entry) throw new Error(`Service "${name}" is not registered`);
    return entry;
  },
};
