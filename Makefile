test:
	python3 -m unittest discover -s tests -t . -v
bench:
	python3 -m sylvie bench
gateway-test:
	node scripts/test_gateway.mjs
serve:
	python3 -m sylvie serve
