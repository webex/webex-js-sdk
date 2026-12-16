import { Command } from 'commander';

/**
 * The Commands class.
 *
 * @remarks
 * This class is used as a foundation for CLI command management.
 *
 * @example
 * ```js
 * const { Commands } = require('@webex/cli-tools');
 *
 * const commands = new Commands()
 *   .mount(configuration)
 *   .process();
 * ```
 *
 * @public
 */
export declare class Commands {
    /**
     * Local Commander Command mutable.
     */
    protected program: Command;
    /**
     * Construct ta new Commands instance.
     */
    constructor();
    /**
     * Mount a new command configuration to this Commands instance.
     *
     * @param command - Command to mount to this Commands instance.
     * @returns - This Commands instance.
     */
    mount<Options>(command: CommandsCommand<Options>): this;
    /**
     * Process this Commands instance.
     *
     * @returns - This Commands instance.
     */
    process(): this;
}

/**
 * Command to be provided to a Commands instance using the new Commands().mount() method.
 *
 * @public
 */
export declare interface CommandsCommand<Options> {
    /**
     * Configuration object to be provided with this Command to a Commands instance.
     */
    config: CommandsConfig;
    /**
     * Handler used to perform logic based on the parsed Command options.
     *
     * @param options - Parsed options from a Commands instance.
     * @returns - Empty Promise.
     */
    handler: (options: Options) => Promise<any>;
}

/**
 * Configuration object to be provided with a Command to a Commands instance.
 *
 * @public
 */
export declare interface CommandsConfig {
    /**
     * Identifier for the associated Command instance.
     */
    name: string;
    /**
     * Description to present when requesting help for the associated Command instance.
     */
    description: string;
    /**
     * Options to be provided with the associated Command to a Commands instance.
     */
    options: Array<CommandsOption>;
}

/**
 * Option to be provided within a Command object to a Commands instance.
 *
 * @public
 */
export declare interface CommandsOption {
    /**
     * Shorthand identifier for this option.
     */
    alias?: string;
    /**
     * Default value to use when no value is provided.
     */
    default?: boolean | string | Array<string>;
    /**
     * Description to present when requestiong help for this Option.
     */
    description: string;
    /**
     * Identifier for this Option.
     */
    name: string;
    /**
     * Whether this option is required to process the associated Command.
     */
    required?: boolean;
    /**
     * Type of this Option.
     */
    type?: string;
}

/**
 * The Executor class.
 *
 * @remarks
 * This class is used to execute a shell command on any platform.
 *
 * @example
 * ```js
 * const { Executor } = require('@webex/cli-tools');
 *
 * Executor.execute(command, configuration)
 *   .then((results) => { console.log(results); });
 * ```
 *
 * @public
 */
export declare class Executor {
    /**
     * Execute a command within the local shell.
     *
     * @param command - Command to execute within the shell.
     * @param config - Configuration of the shell.
     * @returns - Promise resolving to the results of the shell command.
     */
    static execute(command: string, config?: ExecutorConfig): Promise<string>;
    /**
     * Constants associated with the Executor class.
     */
    static get CONSTANTS(): {
        CONFIG: ExecutorConfig;
    };
}

/**
 * Execution configuration object.
 *
 * @public
 */
export declare interface ExecutorConfig {
    /**
     * Whether to silence any console emitions during execution.
     */
    silent?: boolean;
}

export { }
