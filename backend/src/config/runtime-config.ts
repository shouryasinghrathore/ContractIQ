export function integerSetting(
  key: string,
  fallback: number,
  min: number,
  max: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const value = Number(env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function booleanSetting(key: string, fallback: boolean): boolean {
  const value = process.env[key] ?? String(fallback);
  if (value !== 'true' && value !== 'false')
    throw new Error(`${key} must be true or false`);
  return value === 'true';
}
