import type { CallOptions } from '@grpc/grpc-js';

export const withDeadline = (deadlineMs: number): CallOptions => ({ deadline: Date.now() + deadlineMs });
