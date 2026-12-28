import { Global, Module } from '@nestjs/common';
import { withNidCopies } from './nid-copies';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    // ⚕️ Not the bare class: the client that keeps every NID's encrypted copy.
    {
      provide: PrismaService,
      useFactory: () => withNidCopies(new PrismaService()),
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
