import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 5,
  duration: '30s',
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.05'],
    checks: ['rate>0.95'],
  },
};

export default function healthSmoke() {
  const response = http.get('http://127.0.0.1:3001/api/v1/health');
  let body;
  try {
    body = response.json();
  } catch {
    body = {};
  }

  check(response, {
    'health route returns HTTP 200': (r) => r.status === 200,
    'API reports healthy status': () => body.status === 'healthy',
    'Redis reports connected': () => body.redis === 'connected',
  });
  sleep(0.2);
}
