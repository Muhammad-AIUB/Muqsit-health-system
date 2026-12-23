// What the app needs from an online payment gateway. The service is written
// against this; `EpsGateway` is the one implementation, and tests put their own
// behind the token.

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export interface GatewayInit {
  /** Ours, unique, digits only. */
  merchantTxnId: string;
  /** Whole taka. */
  amount: number;
  productName: string;
  customer: { name: string; email: string; phone: string };
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
}

export interface GatewaySession {
  redirectUrl: string;
  gatewayTxnId?: string | null;
}

export interface GatewayVerdict {
  /**
   * `paid` = the gateway itself says this transaction succeeded; the caller
   * still compares `amount`. `pending` = anything not conclusive, an answer
   * that did not come included.
   */
  state: 'paid' | 'failed' | 'cancelled' | 'pending';
  /** Taka the payer was charged; absent when it could not be read. */
  amount?: number;
  gatewayTxnId?: string | null;
  /** The gateway's answer as it came; absent when there was none. */
  raw?: unknown;
}

export interface PaymentGateway {
  /** Every credential is set. */
  configured(): boolean;
  /** Throws `PaymentGatewayError` when no payment page was opened. */
  init(input: GatewayInit): Promise<GatewaySession>;
  /** Asks the gateway, server to server. Never throws for a lost answer. */
  verify(merchantTxnId: string): Promise<GatewayVerdict>;
}

/** `message` is shown to the doctor; `detail` is for the log only. */
export class PaymentGatewayError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}
