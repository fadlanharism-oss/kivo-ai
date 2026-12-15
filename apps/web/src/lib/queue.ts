import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { QUEUE_NAMES, type JobPayload } from "@studio/shared";

let queueInstance: Queue | null = null;

function getContentQueue(): Queue {
  if (!queueInstance) {
    const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
    const connection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
    });
    queueInstance = new Queue(QUEUE_NAMES.CONTENT_JOBS, {
      connection,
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
