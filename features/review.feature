Feature: Reviewing changes with notes to the agent
  While reading a diff I leave notes on lines, then send them all to the session's agent as one
  prompt. The app pastes the prompt and leaves pressing Enter to me.

  @core
  Scenario: Notes become one prompt that quotes the code
    Given a review note on new lines 3 to 4 of "src/app.ts" quoting "let b" that says "Use one line"
    And a review note on old lines 9 to 9 of "src/app.ts" quoting "check()" that says "Why remove this?"
    When the notes are made into a prompt
    Then the prompt mentions "1. src/app.ts, lines 3-4:" before "Use one line"
    And the prompt mentions "2. src/app.ts, line 9 of the version before the change:" before "Why remove this?"

  @core
  Scenario Outline: Notes are sent only when the agent can take them
    Given a session that is <status>
    Then sending review notes is <answer>

    Examples:
      | status        | answer                                    |
      | working       | allowed                                   |
      | idle          | allowed                                   |
      | finished      | allowed                                   |
      | needing input | refused as "waiting for your answer"      |
      | starting      | refused as "still starting"               |

  @ui
  Scenario: Sending a note pastes it into Claude's prompt
    Given a session open in repository "alpha"
    And "notes.txt" in "alpha" gains 2 lines
    And I look at the changes in "alpha"
    When I add the review note "Say why" to the line "added 2"
    And I choose "Send to agent"
    Then I am told "Pasted into the agent's prompt"
    And Claude's terminal in "alpha" shows "Say why"

  @ui
  Scenario: Closing a session with unsent notes warns
    Given a session open in repository "alpha"
    And "notes.txt" in "alpha" gains 2 lines
    And I look at the changes in "alpha"
    When I add the review note "Say why" to the line "added 2"
    And I ask to close the "alpha" session
    Then I am told "1 unsent review note will be lost"
