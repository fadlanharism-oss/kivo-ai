import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { QUEUE_NAMES, type JobPayload } from "@studio/shared";

let queueInstance: Queue | null = null;
let redisClient: Redis | null = null;

function getRedisClient(): Redis {
  if (!redisClient) {
    const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
    });
  }
  return redisClient;
}

function getContentQueue(): Queue {
  if (!queueInstance) {
    queueInstance = new Queue(QUEUE_NAMES.CONTENT_JOBS, {
      connection: getRedisClient(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 3000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
  }
  return queueInstance;
}

export async function enqueueContentJob(payload: JobPayload): Promise<string> {
  const queue = getContentQueue();
  const job = await queue.add(payload.jobType, payload, {
    jobId: payload.renderJobId,
  });
  return job.id ?? payload.renderJobId;
}

/**
 * Menandai job sebagai dibatalkan di Redis (agar worker yang sedang merender langsung berhenti)
 * dan menghapusnya dari antrean BullMQ jika masih menunggu.
 */
export async function cancelContentJob(renderJobId: string): Promise<void> {
  try {
    const redis = getRedisClient();
    await redis.set(`kivo:cancel:${renderJobId}`, "1", "EX", 1800);
    const queue = getContentQueue();
    const job = await queue.getJob(renderJobId);
    if (job) {
      const state = await job.getState();
      if (state === "waiting" || state === "delayed" || state === "prioritized") {
        await job.remove();
      }
    }
  } catch (err) {
    console.warn(
      "[queue] Gagal mengirim sinyal cancel ke Redis/BullMQ:",
      err instanceof Error ? err.message : err
    );
  }
}
