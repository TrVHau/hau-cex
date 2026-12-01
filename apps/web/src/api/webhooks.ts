import apiClient from './client';
import type {
  WebhookDelivery,
  WebhookEventType,
  WebhookSubscription,
} from '../types';

export const webhooksApi = {
  async list(): Promise<WebhookSubscription[]> {
    const res = await apiClient.get<WebhookSubscription[]>('/webhooks');
    return Array.isArray(res.data) ? res.data : [];
  },

  async create(data: {
    url: string;
    events: WebhookEventType[];
    secret?: string;
  }): Promise<WebhookSubscription> {
    const res = await apiClient.post<WebhookSubscription>('/webhooks', data);
    return res.data;
  },

  async update(
    id: string,
    data: { url?: string; events?: WebhookEventType[]; isActive?: boolean },
  ): Promise<WebhookSubscription> {
    const res = await apiClient.patch<WebhookSubscription>(
      `/webhooks/${id}`,
      data,
    );
    return res.data;
  },

  async remove(id: string): Promise<void> {
    await apiClient.delete(`/webhooks/${id}`);
  },

  async testPing(id: string): Promise<WebhookDelivery> {
    const res = await apiClient.post<WebhookDelivery>(`/webhooks/${id}/test`);
    return res.data;
  },
};
