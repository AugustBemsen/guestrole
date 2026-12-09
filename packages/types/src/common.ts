/** Columns every entity gets from the API's BaseEntity. Dates are ISO strings. */
export interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Shape of every `GET /api/<resource>` list response (@dataui/crud, always paginated). */
export interface Paginated<T> {
  data: T[];
  count: number;
  total: number;
  page: number;
  pageCount: number;
}
