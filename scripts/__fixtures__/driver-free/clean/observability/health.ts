import { Registry } from '@prometheus-io/client'
import { HealthIndicator } from '@bymax-one/nest-core/health'

export const health = [Registry, HealthIndicator]
