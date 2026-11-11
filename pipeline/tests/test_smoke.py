import pandas
import pvlib


def test_imports():
    assert pandas.__version__
    assert pvlib.__version__
