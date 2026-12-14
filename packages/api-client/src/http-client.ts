import axios, { type AxiosInstance, type AxiosRequestConfig, isAxiosError } from 'axios';

export interface ApiClientConfig {
  baseUrl: string;
  getToken?: () => string | null | undefined;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(`API request failed with status ${status}`);
  }

  /** Nest puts a string or a list of validation messages in `message`. */
  get messages(): string[] {
    const message = (this.body as { message?: unknown } | undefined)?.message;
    if (Array.isArray(message)) return message.map(String);
    return typeof message === 'string' ? [message] : [];
  }
}

export class HttpClient {
  private readonly axios: AxiosInstance;

  constructor(private config: ApiClientConfig) {
    this.axios = axios.create({
      baseURL: config.baseUrl,
      withCredentials: true,
      headers: { 'Content-Type': 'application/json' },
    });
    this.axios.interceptors.request.use((req) => {
      const token = this.config.getToken?.();
      if (token) req.headers.set('Authorization', `Bearer ${token}`);
      return req;
    });
  }

  /** An absolute or root-relative URL for `path` on the API, for <img src> and download links. */
  url(path: string, query: Record<string, string | undefined> = {}): string {
    const params = new URLSearchParams(
      Object.entries(query).filter((e): e is [string, string] => e[1] !== undefined),
    ).toString();
    return `${this.config.baseUrl.replace(/\/$/, '')}${path}${params ? `?${params}` : ''}`;
  }

  configure(config: Partial<ApiClientConfig>): void {
    this.config = { ...this.config, ...config };
    if (config.baseUrl !== undefined) this.axios.defaults.baseURL = config.baseUrl;
  }

  async request<T>(path: string, init: AxiosRequestConfig = {}): Promise<T> {
    try {
      const res = await this.axios.request<T>({ url: path, ...init });
      return res.data;
    } catch (error) {
      if (!isAxiosError(error)) throw error;
      if (!error.response) {
        throw new ApiError(0, {
          message: 'Could not reach the server. Check your connection and try again.',
        });
      }
      throw new ApiError(error.response.status, error.response.data);
    }
  }

  get<T>(path: string, init?: AxiosRequestConfig) {
    return this.request<T>(path, { ...init, method: 'GET' });
  }

  post<T>(path: string, body?: unknown, init?: AxiosRequestConfig) {
    return this.request<T>(path, { ...init, method: 'POST', data: body });
  }

  put<T>(path: string, body?: unknown, init?: AxiosRequestConfig) {
    return this.request<T>(path, { ...init, method: 'PUT', data: body });
  }

  patch<T>(path: string, body?: unknown, init?: AxiosRequestConfig) {
    return this.request<T>(path, { ...init, method: 'PATCH', data: body });
  }

  delete<T>(path: string, init?: AxiosRequestConfig) {
    return this.request<T>(path, { ...init, method: 'DELETE' });
  }
}
