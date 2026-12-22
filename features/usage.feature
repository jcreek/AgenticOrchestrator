Feature: Plan usage
  The status bar shows how much of each installed agent's plan limits is used, so I can see which agent
  has room left without asking each one. The figures come from the agents' own command lines.

  @core
  Scenario: Claude Code's limits
    When Claude Code reports its usage as
      """
      {"is_error":false,"result":"Current session: 12% used · 1h of 5h · resets Dec 22 at 11pm (Europe/London)\n\nWhat's contributing to your usage?\n  24%  Something else"}
      """
    Then the usage shows "Session" at 12%
    And the usage shows 1 limit

  @core
  Scenario: Codex's limits are named after their length
    When Codex reports its usage as
      """
      {"id":1,"result":{"rateLimits":{"primary":{"usedPercent":47,"windowDurationMins":300},"secondary":{"usedPercent":26,"windowDurationMins":10080}}}}
      """
    Then the usage shows "5 hours" at 47%
    And the usage shows "Week" at 26%

  @core
  Scenario: Codex's limits for single models are listed under their names
    When Codex reports its usage as
      """
      {"id":1,"result":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":47,"windowDurationMins":300}},"rateLimitsByLimitId":{"codex":{"primary":{"usedPercent":47,"windowDurationMins":300}},"x":{"limitName":"Model X","primary":{"usedPercent":100,"windowDurationMins":300}}}}}
      """
    Then the usage shows "5 hours" at 47%
    And the usage shows "Model X: 5 hours" at 100%
    And the usage shows 2 limits

  @core
  Scenario: Claude Code used a model turn to answer
    When Claude Code reports its usage as
      """
      {"is_error":false,"num_turns":1,"result":"Current session: 12% used"}
      """
    Then the usage is unavailable

  @core
  Scenario: Hermes's limits belong to the provider it uses
    When Hermes reports its usage as
      """
      {"provider":"anthropic","windows":[{"label":"Current week","used_percent":99.0,"resets_at":null}]}
      """
    Then the usage shows "Week" at 99%

  @core
  Scenario Outline: A report the app does not understand is never shown as a figure
    When <agent> reports its usage as
      """
      something new
      """
    Then the usage is unavailable

    Examples:
      | agent       |
      | Claude Code |
      | Codex       |
      | Hermes      |

  @core
  Scenario: An agent that is not installed has no usage
    When usage is requested for Hermes, which is not on PATH
    Then the usage is "not installed"

  @ui
  Scenario: Seeing the limits of each agent
    Given the app is open with no sessions
    Then the status bar shows the usage "Claude 85%"
    And the status bar shows the usage "Codex 34%"
    When I open the usage details
    Then the usage details show "Week (all models)"
    And the usage details show "resets Dec 25 at 3am (Europe/London)"
