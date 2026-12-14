Feature: Settings
  Settings tell you which version of the app you are running.

  @ui
  Scenario: Settings shows the app version
    Given the app is open with no sessions
    When I open Settings
    Then Settings shows the app version

  @ui
  Scenario Outline: The theme setting overrides the system colours
    Given the app is open with no sessions
    When I set the theme to "<theme>"
    Then the app is shown in "<theme>" colours

    Examples:
      | theme |
      | light |
      | dark  |
