/* Smoke test: exercises the exact libxml2 APIs 0 A.D.'s headless engine uses
 * (XMBStorage/Xeromyces: xmlReadMemory + tree walk; RelaxNG.cpp: schema validation) */
#include <stdio.h>
#include <string.h>
#include <libxml/parser.h>
#include <libxml/relaxng.h>

int main(void)
{
	LIBXML_TEST_VERSION
	xmlInitParser();

	const char* xml = "<a attr=\"v\"><b>hello wasm</b></a>";
	xmlDocPtr doc = xmlReadMemory(xml, (int)strlen(xml), "test.xml", NULL,
		XML_PARSE_NONET | XML_PARSE_NOCDATA);
	if (!doc)
	{
		printf("FAIL: xmlReadMemory returned NULL\n");
		return 1;
	}
	xmlNodePtr root = xmlDocGetRootElement(doc);
	printf("parsed root=<%s> child=<%s>\n", root->name, root->children->name);

	const char* rng =
		"<element name=\"a\" xmlns=\"http://relaxng.org/ns/structure/1.0\">"
		"<attribute name=\"attr\"/>"
		"<element name=\"b\"><text/></element>"
		"</element>";
	xmlRelaxNGParserCtxtPtr pctx = xmlRelaxNGNewMemParserCtxt(rng, (int)strlen(rng));
	xmlRelaxNGPtr schema = xmlRelaxNGParse(pctx);
	xmlRelaxNGFreeParserCtxt(pctx);
	if (!schema)
	{
		printf("FAIL: xmlRelaxNGParse returned NULL\n");
		return 1;
	}
	xmlRelaxNGValidCtxtPtr vctx = xmlRelaxNGNewValidCtxt(schema);
	int ret = xmlRelaxNGValidateDoc(vctx, doc);
	printf("relaxng validate ret=%d (0=valid)\n", ret);

	xmlRelaxNGFreeValidCtxt(vctx);
	xmlRelaxNGFree(schema);
	xmlFreeDoc(doc);
	xmlCleanupParser();

	if (ret != 0)
		return 1;
	printf("OK: libxml2 %s works in WASM\n", LIBXML_DOTTED_VERSION);
	return 0;
}
