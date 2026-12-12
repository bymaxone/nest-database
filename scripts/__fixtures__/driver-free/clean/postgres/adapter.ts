import { Pool } from 'pg'
import { types } from 'pg-types'

export const adapter = [Pool, types]
