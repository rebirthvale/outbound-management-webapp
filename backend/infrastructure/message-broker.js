// Message Broker (in memory, publish/subscribe). publish() returns at once; the
// subscribers run later, so the producer never waits for them and a failing
// subscriber never breaks the producer. Being in memory, undelivered events are
// lost if the process stops. A real deployment would use RabbitMQ or Kafka.
const MAX_ATTEMPTS = 3;
const subscribers = new Map();

async function deliver(handler, event) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await handler(event);
    } catch (err) {
      console.error(`[broker] ${event.type}: delivery attempt ${attempt} failed: ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 200));
    }
  }
  console.error(`[broker] ${event.type}: dropped`, JSON.stringify(event));
}

module.exports = {
  subscribe(type, handler) {
    subscribers.set(type, [...(subscribers.get(type) || []), handler]);
  },
  publish(type, payload) {
    const event = { type, ...payload };
    for (const handler of subscribers.get(type) || []) setImmediate(deliver, handler, event);
  },
};
