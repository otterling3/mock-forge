import { confirm, input, select } from '@inquirer/prompts';

export interface PromptChoice<T extends string = string> {
  name: string;
  value: T;
  description?: string;
}

export interface TextPromptOptions {
  message: string;
  default?: string;
  validate?: (value: string) => boolean | string | Promise<boolean | string>;
}

export interface SelectPromptOptions<T extends string = string> {
  message: string;
  choices: readonly PromptChoice<T>[];
  default?: T;
}

export interface ConfirmPromptOptions {
  message: string;
  default?: boolean;
}

/**
 * Abstraction over interactive terminal prompts so CLI commands remain testable without a TTY.
 */
export interface PromptAdapter {
  input(options: TextPromptOptions): Promise<string>;
  select<T extends string>(options: SelectPromptOptions<T>): Promise<T>;
  confirm(options: ConfirmPromptOptions): Promise<boolean>;
}

/**
 * Default PromptAdapter backed by `@inquirer/prompts`.
 */
export class InquirerPromptAdapter implements PromptAdapter {
  async input(options: TextPromptOptions): Promise<string> {
    return input({
      message: options.message,
      default: options.default,
      ...(options.validate !== undefined ? { validate: options.validate } : {}),
    });
  }

  async select<T extends string>(options: SelectPromptOptions<T>): Promise<T> {
    return select<T>({
      message: options.message,
      choices: options.choices.map((choice) => ({
        name: choice.name,
        value: choice.value,
        ...(choice.description !== undefined ? { description: choice.description } : {}),
      })),
      ...(options.default !== undefined ? { default: options.default } : {}),
    });
  }

  async confirm(options: ConfirmPromptOptions): Promise<boolean> {
    return confirm({
      message: options.message,
      default: options.default,
    });
  }
}
