export const ROLES_KEY = 'roles';

export const ENGINE_COMMANDS_STREAM = 'stream:engine:commands';
export const ENGINE_EVENTS_STREAM = 'stream:engine:events';
export const MARKET_EVENTS_STREAM = 'stream:market:events';
export const BLOCKCHAIN_EVENTS_STREAM = 'stream:blockchain:events';

export const ENGINE_EVENTS_CONSUMER_GROUP = 'backend-engine-events-v1';
export const MARKET_CONSUMER_GROUP = 'market-websocket-fanout-v1';

export const ORDERBOOK_CACHE_PREFIX = 'cache:orderbook:';
export const AMEND_INFLIGHT_PREFIX = 'amend:inflight:';
export const BLOCKCHAIN_LAST_BLOCK_PREFIX = 'blockchain:last_scanned_block:';

export const POSITIVE_DECIMAL_REGEX = /^\d+(\.\d+)?$/;
export const TOTP_CODE_REGEX = /^\d{6}$/;
