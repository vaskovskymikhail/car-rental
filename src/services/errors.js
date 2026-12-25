export class BusinessError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'BusinessError';
    this.status = status;
  }
}
export const round2 = (x) => Math.round((Number(x) + Number.EPSILON) * 100) / 100;
