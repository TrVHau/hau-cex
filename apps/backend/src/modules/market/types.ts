export interface BestBidAsk {
  bestBid: string | null;
  bestAsk: string | null;
}

export interface MarketSubscribePayload {
  symbol?: string;
  market?: string;
}

export interface MarketSubscribeResponse {
  event: string;
  data: {
    symbol?: string;
    room?: string;
    message?: string;
  };
}
