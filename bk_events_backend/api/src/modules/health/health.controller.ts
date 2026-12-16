import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { Public } from '../../common/auth/decorators.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', db: 'up' };
    } catch {
      throw new HttpException({ message: 'Database unavailable' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }
}
