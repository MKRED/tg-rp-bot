import { BadRequestException } from "@nestjs/common";
import { expect, it } from "vitest";
import { createValidationPipe } from "../../common/validation-pipe.js";
import { CoauthorAnswerDto } from "./coauthor-actions.dto.js";

const pipe = createValidationPipe();
const parse = (body: unknown) => pipe.transform(body, { type: "body", metatype: CoauthorAnswerDto });

it.each([false, true])("требует ID показанного набора даже при пропуске (skipped=%s)", async (skipped) => {
  const body = skipped ? { skipped } : { skipped, answers: ["Маг"] };
  for (const questionSetId of [undefined, "", " ", 42, "a".repeat(65)]) {
    await expect(parse({ ...body, questionSetId })).rejects.toBeInstanceOf(BadRequestException);
  }
  for (const questionSetId of ["a50e044c-c444-47d3-bdd1-76755882c05c", "a".repeat(64)]) {
    await expect(parse({ ...body, questionSetId })).resolves.toMatchObject({ ...body, questionSetId });
  }
});
