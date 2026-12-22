Feature: Finding sessions, files and text
  One box takes me to any session, or to any file in the session I am in. The Search tab finds text
  inside that session's files.

  @core
  Scenario: The files offered are those git would track
    Given a repository "alpha" with "src/main.rs" of 3 lines and "notes.txt" of 3 lines committed
    And "alpha" has an ignored file "debug.log"
    When I list the files in "alpha"
    Then the files are ".gitignore", "README.md", "notes.txt" and "src/main.rs"

  @core
  Scenario Outline: Searching the text of files
    Given a repository "alpha" with "src/main.rs" of 3 lines and "notes.txt" of 3 lines committed
    And "alpha" has an ignored file "debug.log"
    When I search "alpha" for <kind> "<text>"
    Then the search finds "<lines>"

    Examples:
      | kind        | text    | lines                      |
      | text        | LINE 2  | notes.txt:2, src/main.rs:2 |
      | exact case  | LINE 2  |                            |
      | text        | line .  |                            |
      | the pattern | ^line 3 | notes.txt:3, src/main.rs:3 |
      | text        | needle  |                            |

  @ui
  Scenario: Opening a search result at its line
    Given a session open in repository "alpha"
    And "notes.txt" in "alpha" gains 200 lines
    When I search the files of "alpha" for "added 150"
    And I select the search result in "notes.txt"
    Then the editor shows the file "notes.txt"
    And the editor shows the line "added 150"

  @ui
  Scenario: Going to a file by name
    Given a session open in repository "alpha"
    When I press Ctrl+Shift+P, type "notes" and press Enter
    Then the editor shows the file "notes.txt"

  @ui
  Scenario: Going to a session by name
    Given a session open in repository "alpha"
    And a session open in repository "beta"
    When I press Ctrl+Shift+P, type "alpha" and press Enter
    Then the session in "alpha" is shown
