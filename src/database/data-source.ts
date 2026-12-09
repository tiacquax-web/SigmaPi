import 'reflect-metadata';
import { DataSource } from 'typeorm';
import configuration from '../config/configuration.js';
import { buildDataSourceOptions } from './typeorm.config.js';

/** DataSource usado pela CLI do TypeORM (migrations). */
export default new DataSource(buildDataSourceOptions(configuration().db));
