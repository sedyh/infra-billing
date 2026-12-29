import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { API, API_SUB, CONTROLLERS_INFO, ID_PARAM } from '@infra/shared';
import { PaymentsService } from './payments.service';
import {
  CreatePaymentDto,
  PaginatedPaymentsDto,
  PaymentDto,
  PaymentQueryDto,
  UpdatePaymentDto,
} from './dto/payment.dto';

import { CurrencyService } from '../currency/currency.service';

@ApiBearerAuth()
@ApiTags(CONTROLLERS_INFO.PAYMENTS.TAG)
@Controller(API.PAYMENTS)
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly currency: CurrencyService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List payments' })
  @ApiOkResponse({
    type: PaginatedPaymentsDto,
    description:
      'With collapseCharges=true, items also hold charge groups: { month, count, amount, items, … }',
  })
  async list(@Query() query: PaymentQueryDto) {
    const page = await this.payments.list(query);
    await this.currency.attachTableRates(
      page.items.flatMap((row) => ('items' in row ? row.items : [row])),
    );
    return page;
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a payment' })
  @ApiCreatedResponse({ type: PaymentDto })
  create(@Body() dto: CreatePaymentDto) {
    return this.payments.create(dto);
  }

  @Patch(API_SUB.BY_ID)
  @ApiOperation({
    summary:
      "Override the counted amount of a payment (kept across syncs) or edit a manual one's description",
  })
  @ApiOkResponse({ type: PaymentDto })
  update(@Param(ID_PARAM, ParseUUIDPipe) uuid: string, @Body() dto: UpdatePaymentDto) {
    return this.payments.update(uuid, dto);
  }

  @Delete(API_SUB.BY_ID)
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a payment' })
  @ApiNoContentResponse()
  remove(@Param(ID_PARAM, ParseUUIDPipe) uuid: string) {
    return this.payments.remove(uuid);
  }
}
