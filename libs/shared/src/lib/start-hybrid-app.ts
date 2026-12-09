export interface HybridApp {
  init(): Promise<unknown>;
  startAllMicroservices(): Promise<unknown>;
  listen(port: number | string): Promise<unknown>;
}

export const startHybridApp = async (app: HybridApp, port: number | string): Promise<void> => {
  await app.init();
  await app.startAllMicroservices();
  await app.listen(port);
};
