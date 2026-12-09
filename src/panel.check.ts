import { defineCheck } from 'orca/testing'
import {
  FIXTURE_NOW,
  FIXTURE_PROXY_URL,
  RAW_DRAINING_AND_OVERAGE,
  RAW_EMPTY_POOL,
  RAW_HEALTHY_POOL,
  RAW_MULTI_PROVIDER,
  RAW_WARNING_AND_ERROR,
  statusAnswerFrom
} from './fixtures.ts'

export default defineCheck({
  healthy: {
    requests: {
      'teamclaude.status': () => statusAnswerFrom(RAW_HEALTHY_POOL)
    }
  },
  warningAndError: {
    requests: {
      'teamclaude.status': () => statusAnswerFrom(RAW_WARNING_AND_ERROR, 85)
    }
  },
  multiProvider: {
    requests: {
      'teamclaude.status': () => statusAnswerFrom(RAW_MULTI_PROVIDER, 95)
    }
  },
  drainingAndCordoned: {
    requests: {
      'teamclaude.status': () => statusAnswerFrom(RAW_DRAINING_AND_OVERAGE)
    }
  },
  empty: {
    requests: {
      'teamclaude.status': () => statusAnswerFrom(RAW_EMPTY_POOL)
    }
  },
  offline: {
    requests: {
      'teamclaude.status': () => ({
        ok: false as const,
        kind: 'offline' as const,
        error: `Cannot connect to TeamClaude proxy at ${FIXTURE_PROXY_URL}`,
        proxyUrl: FIXTURE_PROXY_URL,
        fetchedAt: FIXTURE_NOW
      })
    }
  },
  authError: {
    requests: {
      'teamclaude.status': () => ({
        ok: false as const,
        kind: 'auth' as const,
        error: 'Authentication failed (401): invalid x-api-key',
        proxyUrl: FIXTURE_PROXY_URL,
        fetchedAt: FIXTURE_NOW
      })
    }
  }
})
