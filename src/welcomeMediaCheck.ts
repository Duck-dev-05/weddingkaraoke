export function isCurrentWelcomeMediaCheck(
  requestId: number,
  currentRequestId: number,
  configKey: string,
  currentConfigKey: string | null,
): boolean {
  return requestId === currentRequestId && configKey === currentConfigKey;
}
