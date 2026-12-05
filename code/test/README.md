# Verification tests

Run the unit and API tests from `code` in Windows CMD:

```cmd
set PYTHONPATH=src
python -m unittest discover -s test\verification -p "test_*.py" -v
```

The suite covers deterministic rule boundaries, cross-document checks,
report hashing, API validation, and all labeled public training cases.
