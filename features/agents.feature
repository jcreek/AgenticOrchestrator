Feature: Choosing the agent for each session
  Each tab runs Claude Code, Codex or Hermes. The app starts each agent with its own command line,
  resumes a conversation only where it can find the right one, and follows the status of agents
  that `claude agents` does not list through their terminal.

  @core
  Scenario Outline: Each agent starts with its own command line
    When a new <agent> session starts with the prompt "fix the build"
    Then the program is "<program>"
    And its arguments are <arguments>

    Examples:
      | agent       | program | arguments                                                                                        |
      | Claude Code | claude  | "--session-id", the id, "--", "fix the build"                                                    |
      | Codex       | codex   | "--", "fix the build"                                                                            |
      | Hermes      | hermes  | "chat", "--continue", the title, "--create-if-missing", "--query=fix the build"                  |

  @core
  Scenario: Codex continues its latest session in the folder
    When a Codex session continues
    Then the program is "codex"
    And its arguments are "resume", "--last"

  @core
  Scenario: Codex can open its picker of the sessions in the folder
    When a Codex session is picked
    Then the program is "codex"
    And its arguments are "resume"

  @core
  Scenario: Hermes offers no session picker, because its picker lists every project's sessions
    When a Hermes session is picked
    Then it is refused because Hermes cannot be started that way

  @core
  Scenario: Hermes is never continued by folder, because its latest session may be another project's
    When a Hermes session continues
    Then it is refused because Hermes cannot be started that way

  @core
  Scenario: A tab can resume only an agent that has run in it
    Given a repository "alpha" open as a workspace
    Then "alpha" cannot resume Claude Code, Codex or Hermes
    When Codex and Hermes have run in "alpha"
    Then "alpha" can resume Codex and Hermes but not Claude Code

  @core
  Scenario: Tabs saved before agents could be chosen run Claude Code
    Given a saved state file from before agents could be chosen
    When the saved state is loaded
    Then every tab runs Claude Code

  @core
  Scenario Outline: The output of an agent that cannot report its status becomes the session's status
    Given a session that is <before>
    When its terminal shows <output> while its tab is <view>
    Then the session is <status>

    Examples:
      | before   | output                                     | view        | status   |
      | starting | a short startup banner                     | not in view | starting |
      | starting | output for two seconds                     | not in view | Working  |
      | working  | nothing for four seconds                   | not in view | Finished |
      | working  | nothing for four seconds                   | in view     | Idle     |
      | idle     | output just after a keystroke              | not in view | Idle     |
      | finished | output just after a resize                 | not in view | Finished |
      | starting | a short startup banner, then four quiet seconds | not in view | Idle |

  @core
  Scenario Outline: A status the agent reports itself wins over what its output suggests
    Given a session that is <before>
    When its terminal shows <output> while its tab is not in view
    Then the session is <status>

    Examples:
      | before  | output                                           | status                   |
      | working | a report that it is working, then a quiet minute | Working                  |
      | working | a report that it needs permission                | Needs permission         |
      | working | a report that it has a question                  | Waiting for input        |
      | working | a report that its turn is over                   | Finished                 |
