// Every network call of the app lives here (doc 01 §0.3): fetch to relative /api paths.
import type { Choice, Subject } from './conflicts';

export interface Student { id: string; name: string; program: string; email: string }
export interface Schedule { id: string; studentId: string; choices: Choice[] }

export class ApiError extends Error {
  constructor(public status: number, public body: { error?: string; conflicts?: string[] }) {
    super(body.error ?? `HTTP ${status}`);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

const put = (body: unknown): RequestInit => ({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const getSubjects = () => request<Subject[]>('/api/subjects');
export const getStudent = (id: string) => request<Student>(`/api/students/${encodeURIComponent(id)}`);
export const putStudent = (s: Student) => request<Student>(`/api/students/${encodeURIComponent(s.id)}`, put(s));
export const getSchedule = (id: string) => request<Schedule>(`/api/schedules/${encodeURIComponent(id)}`);
export const putSchedule = (id: string, studentId: string, choices: Choice[]) =>
  request<Schedule>(`/api/schedules/${encodeURIComponent(id)}`, put({ studentId, choices }));

/** Schedule id derived from the student id: A01-2391 -> s-2391. */
export const scheduleIdFor = (studentId: string) => `s-${studentId.split('-')[1]}`;
