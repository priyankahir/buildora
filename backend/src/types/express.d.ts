declare global {
  namespace Express {
    interface Request {
      /** Input that passed Yup validation (see middlewares/validate.ts). */
      valid?: { params?: unknown; query?: unknown; body?: unknown };
    }
  }
}

export {};
