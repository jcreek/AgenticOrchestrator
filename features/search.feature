Feature: Finding sessions, files and text
  One box takes me to any session, or to any file in the session I am in.

  @core
  Scenario: The files offered are those git would track
    Given a repository "alpha" with "src/main.rs" of 3 lines and "notes.txt" of 3 lines committed
    And "alpha" has an ignored file "debug.log"
    When I list the files in "alpha"
    Then the files are ".gitignore", "README.md", "notes.txt" and "src/main.rs"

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
