import { createClient } from 'redis';
import dotenv from 'dotenv'
const redisClient = createClient({
  url: process.env.REDIS_URL
});

redisClient.on('error', (err) => console.error('Redis Client Error:', err));
redisClient.on('connect', () => console.log('Connected to Docker Redis successfully.'));

(async () => {
  await redisClient.connect();
})();

export default redisClient;