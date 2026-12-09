import { managementApi } from './broker';
import { waitForDatabase } from './database';

const waitForBroker = async (deadline: number): Promise<void> => {
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      await managementApi('GET', '/api/overview');
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw new Error(
    'RabbitMQ is not reachable: start it with `docker compose up -d` or set RABBITMQ_URL and RABBITMQ_MANAGEMENT_URL',
    { cause: lastError },
  );
};

export default async function setup(): Promise<void> {
  const deadline = Date.now() + 60_000;
  await waitForBroker(deadline);
  await waitForDatabase(deadline);
}
