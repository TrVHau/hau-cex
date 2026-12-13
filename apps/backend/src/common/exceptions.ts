import { HttpException, HttpStatus } from '@nestjs/common';

class DomainHttpException extends HttpException {
  constructor(code: string, message: string, status: HttpStatus) {
    super({ error: { code, message } }, status);
  }
}

export class IdempotencyConflictException extends DomainHttpException {
  constructor() {
    super(
      'IDEMPOTENCY_CONFLICT',
      'A request with the same idempotency key has already been processed.',
      HttpStatus.CONFLICT,
    );
  }
}

export class InsufficientBalanceException extends DomainHttpException {
  constructor() {
    super(
      'INSUFFICIENT_BALANCE',
      'Insufficient balance to perform this operation.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

export class InvalidAmountException extends DomainHttpException {
  constructor() {
    super(
      'INVALID_AMOUNT',
      'Amount must be greater than zero.',
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class MarketNotFoundException extends DomainHttpException {
  constructor() {
    super(
      'MARKET_NOT_FOUND',
      'The specified market could not be found.',
      HttpStatus.NOT_FOUND,
    );
  }
}

export class MarketNotReadyException extends DomainHttpException {
  constructor() {
    super(
      'MARKET_NOT_READY',
      'The specified market is not ready for trading.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

export class MarketSuspendedException extends DomainHttpException {
  constructor() {
    super(
      'MARKET_SUSPENDED',
      'The specified market is suspended.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

export class OrderNotCancellableException extends DomainHttpException {
  constructor() {
    super(
      'ORDER_NOT_CANCELLABLE',
      'The specified order cannot be cancelled.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

export class OrderNotFoundException extends DomainHttpException {
  constructor() {
    super(
      'ORDER_NOT_FOUND',
      'The specified order could not be found.',
      HttpStatus.NOT_FOUND,
    );
  }
}

export class ValidationException extends DomainHttpException {
  constructor(message?: string) {
    super(
      'VALIDATION_ERROR',
      message || 'Validation failed for the provided input.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

export class WalletNotFoundException extends DomainHttpException {
  constructor(detail?: string) {
    super(
      'WALLET_NOT_FOUND',
      detail
        ? `Wallet not found: ${detail}`
        : 'The specified wallet could not be found.',
      HttpStatus.NOT_FOUND,
    );
  }
}
