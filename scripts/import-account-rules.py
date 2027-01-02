"""Reads the account rules out of the installed ronovo_portfolio_auth package and writes
src/lib/fixtures/account-rules.json: the package's numbers, texts and questions, and what its own checks say about
the sample usernames, passwords and answers below. src/lib/accountRules.test.ts holds the tracker's rules to that
file. Nothing in the package is changed. Run it after the package changes:

    npm run import:account-rules
"""
import json
import sys
import tempfile
import tomllib
from importlib.metadata import version
from pathlib import Path

from werkzeug.security import generate_password_hash

from ronovo_portfolio_auth import accounts, login_limiter, security_questions

OUT = Path(__file__).resolve().parent.parent / "src" / "lib" / "fixtures" / "account-rules.json"

USERNAMES = [
    "abc", "ab", "a" * 20, "a" * 21, "pi-lot_9", "Pilot", "", "   ", " pilot ", "\tpilot\n", "pi lot", "pilot!",
    "pil\u00e9", "\u001fpilot\u001f", "\u0085pilot", "\ufeffpilot", "pilot\u00a0",
]
PASSWORDS = [
    "short1!", "longenough", "longenough!", "12345678", "1234567!", "with space", "a" * 127 + "!", "a" * 128 + "!",
    "\U0001F600" * 4, "\U0001F600" * 8, "\U0001F600" * 127 + "!", "\U0001F600" * 128 + "!", "pass\u00e9word",
]
ANSWERS = [
    "Blue", "  Blue  Whale ", "BLUE\tWHALE", "blue\nwhale", "", "   ", "a" * 100, "a" * 101, " " + "a" * 100 + " ",
    "blue\u00a0whale", "blue\u001fwhale", "blue\u0085whale", "blue\ufeffwhale", "blue\u3000whale",
    "\u00c9COLE", "\u0130stanbul", "\u039f\u0394\u039f\u03a3", "STRASSE", "\U0001F600" * 100, "\U0001F600" * 101,
]

QUESTION = security_questions.QUESTIONS[0]
# The package's own verdicts on an answer, named.
ANSWER_KINDS = {
    None: "ok",
    security_questions.problem(QUESTION, ""): "empty",
    security_questions.problem(QUESTION, "a" * (security_questions.MAX_ANSWER_LENGTH + 1)): "long",
}


def package_version() -> str:
    """The version of the code that was read. An editable install runs the checkout's code while its installed
    metadata can be older, so the checkout's pyproject.toml is asked first."""
    project = Path(accounts.__file__).resolve().parents[2] / "pyproject.toml"
    if project.is_file():
        return tomllib.loads(project.read_text(encoding="utf-8"))["project"]["version"]
    return version("ronovo-portfolio-auth")


def registration_refusal() -> str:
    """What the package says when its sign-up cap is reached, read by reaching it. The first sign-up is taken, so
    the second is refused for the cap and not for a rule the sample breaks."""
    with tempfile.TemporaryDirectory() as folder:
        book = accounts.Accounts(accounts.database(Path(folder) / "accounts.db"))
        book.max_registrations = 1
        book.register("first", "longenough!", QUESTION, "answer")
        try:
            book.register("second", "longenough!", QUESTION, "answer")
        except accounts.AccountError as refused:
            return str(refused)
    raise SystemExit("The package took a sign-up past its cap.")


def password_accepted(password: str) -> bool:
    try:
        accounts._check_new_password(password)
    except accounts.AccountError:
        return False
    return True


def answer_verdict(answer: str) -> str:
    return ANSWER_KINDS[security_questions.problem(QUESTION, answer)]


if __name__ == "__main__":
    if len(ANSWER_KINDS) != 3:
        raise SystemExit("The package gives an empty answer and an over-long one the same verdict, or takes one.")
    rules = {
        "minUsernameLength": accounts.MIN_USERNAME_LENGTH,
        "maxUsernameLength": accounts.MAX_USERNAME_LENGTH,
        "usernameRule": accounts.USERNAME_RULE,
        "minPasswordLength": accounts.MIN_PASSWORD_LENGTH,
        "maxPasswordLength": accounts.MAX_PASSWORD_LENGTH,
        "passwordRule": accounts.PASSWORD_RULE,
        "passwordHash": generate_password_hash("sample").split("$")[0],
        "maxRegistrations": accounts.MAX_REGISTRATIONS,
        "registrationWindowSeconds": accounts.REGISTRATION_WINDOW_SECONDS,
        "tooManyRegistrations": registration_refusal(),
        "maxLoginFailures": login_limiter.MAX_FAILURES,
        "loginLockSeconds": login_limiter.LOCK_SECONDS,
        "lockedOut": str(login_limiter.LockedOut()),
        "questions": security_questions.QUESTIONS,
        "maxAnswerLength": security_questions.MAX_ANSWER_LENGTH,
        "maxResetFailures": security_questions.MAX_RESET_FAILURES,
        "resetLockSeconds": security_questions.RESET_LOCK_SECONDS,
        # Every character str.strip() and str.split() treat as a space.
        "spaces": [code for code in range(sys.maxunicode + 1) if chr(code).isspace()],
    }
    samples = {
        "usernames": [
            {"typed": name, "accepted": bool(accounts.USERNAME_PATTERN.fullmatch(accounts._clean(name)))}
            for name in USERNAMES
        ],
        "passwords": [{"typed": password, "accepted": password_accepted(password)} for password in PASSWORDS],
        "answers": [
            {"typed": answer, "kept": security_questions.normalize_answer(answer), "verdict": answer_verdict(answer)}
            for answer in ANSWERS
        ],
    }
    OUT.write_text(json.dumps(
        {"package": "ronovo-portfolio-auth", "version": package_version(), "rules": rules, "samples": samples},
        indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUT}")
